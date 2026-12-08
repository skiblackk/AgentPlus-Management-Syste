import { afterEach, describe, expect, it, vi } from "vitest";
import { invokeLLM, resolveModelProvider } from "./_core/llm";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Every credential is cleared first, so the host machine's own keys cannot decide a test. */
function only(env: Record<string, string>) {
  for (const key of [
    "GROQ_API_KEY",
    "GROQ_BASE_URL",
    "GROQ_MODEL",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_MODEL",
    "MANUS_API_URL",
    "MANUS_API_KEY",
  ]) {
    vi.stubEnv(key, "");
  }
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

describe("which model answers", () => {
  it("uses a Groq key against its OpenAI-compatible endpoint", () => {
    only({ GROQ_API_KEY: "gsk-test" });
    expect(resolveModelProvider()).toMatchObject({
      id: "groq",
      key: "gsk-test",
      chatUrl: "https://api.groq.com/openai/v1/chat/completions",
      modelsUrl: "https://api.groq.com/openai/v1/models",
      defaultModel: "openai/gpt-oss-120b",
    });
  });

  it("lets the Groq model and base URL be overridden", () => {
    only({ GROQ_API_KEY: "gsk-test", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_BASE_URL: "https://proxy.example/openai/v1/" });
    expect(resolveModelProvider()).toMatchObject({
      chatUrl: "https://proxy.example/openai/v1/chat/completions",
      defaultModel: "openai/gpt-oss-120b",
    });
  });

  it("takes any OpenAI-compatible provider from the OPENAI_* variables", () => {
    only({
      OPENAI_API_KEY: "sk-test",
      OPENAI_BASE_URL: "https://openrouter.ai/api/v1",
      OPENAI_MODEL: "meta-llama/llama-3.3-70b-instruct",
    });
    expect(resolveModelProvider()).toMatchObject({
      id: "openai",
      key: "sk-test",
      chatUrl: "https://openrouter.ai/api/v1/chat/completions",
      modelsUrl: "https://openrouter.ai/api/v1/models",
      defaultModel: "meta-llama/llama-3.3-70b-instruct",
    });
  });

  it("falls back to OpenAI's own endpoint when no base URL is given", () => {
    only({ OPENAI_API_KEY: "sk-test" });
    expect(resolveModelProvider()).toMatchObject({
      chatUrl: "https://api.openai.com/v1/chat/completions",
      defaultModel: "gpt-4o-mini",
    });
  });

  it("keeps Manus working, and lets Manus choose the model itself", () => {
    only({ MANUS_API_URL: "https://api.example/", MANUS_API_KEY: "manus-test" });
    const provider = resolveModelProvider();
    expect(provider).toMatchObject({
      id: "manus",
      chatUrl: "https://api.example/v1/chat/completions",
      modelsUrl: "https://api.example/v1/models",
    });
    expect(provider?.defaultModel).toBeUndefined();
  });

  it("prefers Groq when several credentials are present", () => {
    only({
      GROQ_API_KEY: "gsk-test",
      OPENAI_API_KEY: "sk-test",
      MANUS_API_URL: "https://api.example",
      MANUS_API_KEY: "manus-test",
    });
    expect(resolveModelProvider()?.id).toBe("groq");
  });

  it("names every variable instead of guessing a provider when nothing is set", async () => {
    only({});
    expect(resolveModelProvider()).toBeNull();

    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(invokeLLM({ messages: [{ role: "user", content: "hello" }] })).rejects.toThrow(
      /GROQ_API_KEY[\s\S]*OPENAI_API_KEY[\s\S]*MANUS_API_URL/
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("sends the default model and the chosen key to the chat endpoint", async () => {
    only({ GROQ_API_KEY: "gsk-test" });
    const request = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "chatcmpl-test",
          created: 1,
          model: "openai/gpt-oss-120b",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", request);

    const result = await invokeLLM({ messages: [{ role: "user", content: "hello" }], maxTokens: 32 });
    expect(result.model).toBe("openai/gpt-oss-120b");

    const [url, init] = request.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer gsk-test");
    expect(JSON.parse(init.body)).toMatchObject({
      model: "openai/gpt-oss-120b",
      max_tokens: 32,
      messages: [{ role: "user", content: "hello" }],
    });
  });

  it("hands a long rate limit straight back instead of holding the request open", async () => {
    only({ GROQ_API_KEY: "gsk-test" });
    const request = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Rate limit reached" } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "30" },
      })
    );
    vi.stubGlobal("fetch", request);

    await expect(invokeLLM({ messages: [{ role: "user", content: "hello" }] })).rejects.toMatchObject({
      name: "LlmHttpError",
      status: 429,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("still waits out a rate limit that only asks for a moment", async () => {
    only({ GROQ_API_KEY: "gsk-test" });
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("{}", { status: 429, headers: { "retry-after": "0" } })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "chatcmpl-test",
            created: 1,
            model: "openai/gpt-oss-120b",
            choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
    vi.stubGlobal("fetch", request);

    const result = await invokeLLM({ messages: [{ role: "user", content: "hello" }] });
    expect(result.choices[0]?.message.content).toBe("ok");
    expect(request).toHaveBeenCalledTimes(2);
  });
});
