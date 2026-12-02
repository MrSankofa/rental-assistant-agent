"use strict";
const fs=require("fs");
const path=require("path");
const html=fs.readFileSync(path.join(__dirname,"../../public/index.html"),"utf8");
test("welcome choices are presented as the assistant's own chat content",()=>{
 expect(html).toMatch(/id="messages"[\s\S]*class="message assistant welcome-message"[\s\S]*id="suggestions"/);
 expect(html).toMatch(/const reply = addMessage\(data.answer, "assistant"\);\s*reply.appendChild\(assistantActions\)/);
 expect((html.match(/id="messages"/g)||[]).length).toBe(1);
});
test("followup form lives in transcript and stays hidden until requested",()=>{
 expect(html).toMatch(/id="messages"[\s\S]*id="contactIntake"[^>]*hidden/);
 expect(html).toContain('id="contactIntakeTurn" class="chat-turn assistant" hidden');
 expect(html).toContain("messages.appendChild(contactIntakeTurn)");
 expect(html).toContain('contactIntakeTurn.hidden = false');
 expect(html).toContain('contactIntake.hidden = false');
 expect(html).toContain('scheduleTourJump.hidden = false');
 expect(html).toContain('humanHelpJump.hidden = false');
 expect(html).toContain('contactIntake.hidden = true');
 expect(html).toContain('contactIntakeTurn.hidden = true');
 expect(html).toContain("messages.appendChild(showingNextTurn)");
});
test("real inquiries keep explicit consent, verification and privacy controls",()=>{
 for(const item of ["name=\"recording\" required","name=\"emailConsent\"",
  'id="humanVerification"','id="privacyLink"',"turnstile.getResponse","turnstileToken"])
  expect(html).toContain(item);
 expect(html).toContain('name="phone" type="tel"');
 expect(html).toContain('Please provide an email address or phone number.');
 expect(html).toMatch(/\[hidden\] \{ display: none !important; \}/);
});

test("assistant and visitor display distinct branded/decorative avatars",()=>{
 expect(html).toContain('class="chat-avatar assistant"');
 expect(html).toContain('logo.src = "/assets/brand/logo-mark-64.png"');
 expect(html).toContain('createTurn(role, div)');
 expect(html).toContain('document.createElementNS("http://www.w3.org/2000/svg", "svg")');
 expect(html).toContain('turn.className = "chat-turn " + role');
});
test("thinking dots appear during request and are removed on success or failure",()=>{
 expect(html).toContain("const typingTurn = addTypingIndicator()");
 expect(html).toMatch(/finally\s*\{\s*typingTurn\.remove\(\)/);
 expect(html).toContain('bubble.setAttribute("role", "status")');
 expect(html).toContain("prefers-reduced-motion: reduce");
 expect(html).toContain("animation: typing-pulse");
});

test("showing interest opens minimal first-and-last-name intake before link",()=>{
  expect(html).toContain('name="firstName"');
  expect(html).toContain('name="lastName"');
  expect(html).toContain('name="email" type="email"');
  expect(html).toContain('name="phone" type="tel"');
  expect(html).toContain('Provide at least one contact method: email or phone.');
  expect(html).toContain('id="inquiryExtraFields"');
  expect(html).toContain('function openLeadForm(mode)');
  expect(html).toContain('openLeadForm("showing")');
  expect(html).toContain('openLeadForm("human")');
  expect(html).toContain('propertySelect.value = "ziegler"');
  expect(html).toContain('showing ? "Tour inquiry" : "Human follow-up"');
  expect(html).toContain('showing ? "Continue to showing times"');
  expect(html).toContain('String(values.get("firstName") || "").trim()');
  expect(html).toContain('String(values.get("lastName") || "").trim()');
  expect(html).toContain('Phone-only inquiries may require staff review');
  expect(html).toContain('bookingRecorded === false');
});

describe("Phase 25D Detroit inquiry UI", () => {
  test("exposes dedicated Detroit inquiry action", () => {
    expect(html).toContain('id="detroitInquiryJump"');
    expect(html).toContain("I'm interested in Detroit");
    expect(html).toContain("detroitInquiryJump.hidden = false");
    expect(html).toContain('openLeadForm("detroit")');
  });

  test("Detroit interest uses staff-reviewed inquiry rather than booking", () => {
    expect(html).toContain(
      'detroit || dearborn ? "General property question"'
    );
    expect(html).toContain("Register Detroit interest");
    expect(html).toContain(
      "Your Detroit rental interest has been recorded for staff review."
    );
  });

  test("human follow-up can select either property", () => {
    expect(html).not.toContain(
      'if (option.value === "virginia") option.disabled = true'
    );
    expect(html).toContain("!(human && isLiveIntake)");
  });

  test("typed tour requests require verified Dearborn Heights context", () => {
    expect(html).toContain(
      '!scheduleTourJump.hidden && currentPropertyId === "ziegler"'
    );
  });
});

describe("Phase 25D symmetrical property inquiries", () => {
  test("both properties have dedicated interest buttons", () => {
    expect(html).toContain('id="dearbornInquiryJump"');
    expect(html).toContain('id="detroitInquiryJump"');
    expect(html).toContain("I'm interested in Dearborn Heights");
    expect(html).toContain("I'm interested in Detroit");
  });

  test("Dearborn interest is separate from tour scheduling", () => {
    expect(html).toContain('openLeadForm("dearborn")');
    expect(html).toContain("Register Dearborn Heights interest");
    expect(html).toContain(
      'detroit || dearborn ? "General property question"'
    );
    expect(html).toContain(
      "Your Dearborn Heights rental interest has been recorded"
    );
  });

  test("Dearborn interest requires enabled production intake", () => {
    expect(html).toContain(
      "dearbornInquiryJump.hidden = false"
    );
    expect(html).toContain(
      "dearborn ? dearbornInquiryJump"
    );
  });
});
