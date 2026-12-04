import { describe, expect, it } from "vitest";
import { resetPasswordTemplate } from "./templates";

describe("resetPasswordTemplate", () => {
  const resetLink = "https://jotlist.eukron.com/reset-password?token=a&b=c";

  it("keeps the subject and says the link is valid 1 hour", () => {
    const email = resetPasswordTemplate(resetLink, "สมชาย");
    expect(email.subject).toBe("ตั้งรหัสผ่านใหม่ - JotList");
    expect(email.html).toContain("1 ชั่วโมง");
    expect(email.html).toContain("สวัสดี สมชาย,");
    expect(email.html).toContain("JOB 003 - JOTLIST");
  });

  it("works without a name, escapes the link, and keeps it first in the text", () => {
    const email = resetPasswordTemplate(resetLink);
    expect(email.html).toContain("สวัสดี,");
    expect(email.html).toContain('href="https://jotlist.eukron.com/reset-password?token=a&amp;b=c"');
    expect(email.text.match(/https?:\/\/\S+/)?.[0]).toBe(resetLink);
    expect(email.text.split("\n")).toContain(resetLink);
    expect(email.link).toBe(resetLink);
  });
});

describe("inline styles", () => {
  const { html } = resetPasswordTemplate("https://jotlist.eukron.com/reset-password?token=abc", "สมชาย");

  it("every style attribute is well-formed and font names use single quotes", () => {
    const values = [...html.matchAll(/style="([^"]*)"/g)].map((match) => match[1] ?? "");
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).toMatch(/^([a-z-]+:[^;]+;)*[a-z-]+:[^;]+$/);
    expect(html).toMatch(/style="[^"]*font-family:'Bricolage Grotesque'/);
    expect(html).not.toMatch(/"(Bricolage|Noto|IBM|Helvetica|SFMono|Courier|Sarabun)/);
    expect(html).not.toMatch(/style="[^"]*"[^\s>]/);
  });
});
