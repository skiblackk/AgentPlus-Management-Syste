import { describe, expect, it } from "vitest";
import { splitTodoText } from "./todoParser";

describe("splitTodoText", () => {
  it("returns nothing for empty or blank text", () => {
    expect(splitTodoText("")).toEqual([]);
    expect(splitTodoText("   \n  ")).toEqual([]);
  });

  it("splits a paragraph into sentences", () => {
    expect(splitTodoText("Call the client. Finish the homepage design. Send the invoice.")).toEqual([
      "Call the client",
      "Finish the homepage design",
      "Send the invoice",
    ]);
  });

  it("splits on joining words", () => {
    expect(splitTodoText("Finish the design, then send the invoice and also update the site")).toEqual([
      "Finish the design",
      "Send the invoice",
      "Update the site",
    ]);
  });

  it("treats a comma-separated sentence as a list", () => {
    expect(splitTodoText("Buy milk, call mom, finish the report")).toEqual([
      "Buy milk",
      "Call mom",
      "Finish the report",
    ]);
  });

  it("reads numbered and bulleted lines and drops the markers", () => {
    expect(splitTodoText("1. Call the client\n- Finish the design\n• Send the invoice")).toEqual([
      "Call the client",
      "Finish the design",
      "Send the invoice",
    ]);
  });

  it("removes filler words", () => {
    expect(splitTodoText("Please remember to call the client. I need to send the invoice.")).toEqual([
      "Call the client",
      "Send the invoice",
    ]);
  });

  it("keeps ordinary uses of connector words inside one item", () => {
    expect(splitTodoText("Prepare the report for next week")).toEqual([
      "Prepare the report for next week",
    ]);
    expect(splitTodoText("The client also asked for a new logo")).toEqual([
      "The client also asked for a new logo",
    ]);
  });

  it("drops duplicates and short fragments", () => {
    expect(splitTodoText("Call the client. Call the client. .")).toEqual(["Call the client"]);
  });

  it("keeps the order and caps each title", () => {
    const long = "a".repeat(300);
    const [title] = splitTodoText(long);
    expect(title.length).toBe(240);
  });
});
