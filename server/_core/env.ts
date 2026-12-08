// Values are read at use time so a deployment can supply them at runtime.
export const ENV = {
  get appId() { return process.env.MANUS_PROJECT_ID ?? ""; },
  // The app's own session-signing secret. MANUS_JWT_SECRET is still honoured so
  // an existing deployment keeps working after this rename.
  get cookieSecret() { return process.env.SESSION_SECRET || process.env.MANUS_JWT_SECRET || ""; },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get vapidPublicKey() { return process.env.VAPID_PUBLIC_KEY ?? ""; },
  get vapidPrivateKey() { return process.env.VAPID_PRIVATE_KEY ?? ""; },
  get vapidSubject() { return process.env.VAPID_SUBJECT ?? "mailto:agentplus@localhost"; },
  get oAuthServerUrl() { return process.env.MANUS_OAUTH_API_URL ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
  // Text generation. Whichever credential is present answers, checked in this order:
  // Groq, then any OpenAI-compatible endpoint, then the Manus platform.
  get groqApiKey() { return process.env.GROQ_API_KEY ?? ""; },
  get groqBaseUrl() { return process.env.GROQ_BASE_URL ?? ""; },
  get groqModel() { return process.env.GROQ_MODEL ?? ""; },
  get openAiApiKey() { return process.env.OPENAI_API_KEY ?? ""; },
  get openAiBaseUrl() { return process.env.OPENAI_BASE_URL ?? ""; },
  get openAiModel() { return process.env.OPENAI_MODEL ?? ""; },
  get websiteIngestToken() { return process.env.WEBSITE_INGEST_TOKEN ?? ""; },
};
