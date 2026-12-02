"use strict";

const {
  platforms,
  templates,
  getTemplates,
  getTemplate
} = require("../public/staff-message-templates");

describe("Staff communication template catalog", () => {
  test("supports the three approved platforms", () => {
    expect(platforms).toEqual([
      "Zillow",
      "Facebook Marketplace",
      "Airbnb"
    ]);
  });

  test("provides sixteen initial templates", () => {
    expect(templates).toHaveLength(16);
  });

  test("all templates have unique identifiers", () => {
    expect(new Set(
      templates.map(t => t.id)
    ).size).toBe(templates.length);
  });

  test.each([
    ["Zillow",7],
    ["Facebook Marketplace",5],
    ["Airbnb",4]
  ])("returns only %s templates", (platform,count) => {
    const result = getTemplates(platform);

    expect(result).toHaveLength(count);

    expect(result.every(
      t => t.platform === platform
    )).toBe(true);
  });

  test("unknown platforms return no templates", () => {
    expect(getTemplates("Unknown")).toEqual([]);
  });

  test("unknown template identifiers return null", () => {
    expect(getTemplate("Zillow","unknown")).toBeNull();
  });

  test("prevents cross-platform template selection", () => {
    expect(
      getTemplate("Airbnb","zillow-agent")
    ).toBeNull();
  });

  test("Airbnb templates contain no external links", () => {
    for (const template of getTemplates("Airbnb")) {
      expect(template.message).not.toMatch(
        /https?:\/\/|www\.|@[\w.-]+\.[a-z]{2,}/i
      );
    }
  });

  test("Detroit clarification distinguishes room from apartment", () => {
    const template = getTemplate(
      "Zillow","zillow-detroit"
    );

    expect(template.message).toMatch(/private room/i);
    expect(template.message).toMatch(/shared residence/i);
    expect(template.message).toMatch(/entire apartment/i);
  });

  test("multiple-room response identifies both rooms", () => {
    const template = getTemplate(
      "Zillow","zillow-multiple"
    );

    expect(template.message).toContain("2A");
    expect(template.message).toContain("2B");
    expect(template.message).not.toMatch(/only one person/i);
  });

  test("agent handoff preserves direct communication option", () => {
    for (const platform of [
      "Zillow","Facebook Marketplace"
    ]) {
      const template = getTemplates(platform)
        .find(t => t.id.endsWith("-agent"));

      expect(template.message).toContain(
        "https://rental-assistant-live-candidate-mucnnafpaa-ul.a.run.app/"
      );

      expect(template.message).toMatch(
        /continue messaging me here/i
      );

      expect(template.externalHandoff).toBe(true);
    }
  });

  test("all messages are nonempty and bounded", () => {
    for (const template of templates) {
      expect(template.title.trim().length)
        .toBeGreaterThan(0);

      expect(template.message.trim().length)
        .toBeGreaterThan(0);

      expect(template.message.length)
        .toBeLessThanOrEqual(2000);
    }
  });

  test("catalog defaults cannot be accidentally mutated", () => {
    expect(Object.isFrozen(templates)).toBe(true);

    expect(templates.every(
      Object.isFrozen
    )).toBe(true);
  });
});
