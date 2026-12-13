import { test } from "node:test";
import assert from "node:assert/strict";
import { chatBoxDecision, isSendIcon, pickChatBox, postedConfirmed, type TextareaInfo } from "./chatPoster";

const ta = (over: Partial<TextareaInfo> = {}): TextareaInfo => ({
  id: "",
  name: "",
  className: "",
  ariaLabel: "",
  visible: true,
  inChatPanel: false,
  ours: false,
  ...over,
});
const recaptcha = ta({ id: "g-recaptcha-response", name: "g-recaptcha-response", className: "g-recaptcha-response", visible: false });

test("with the chat closed, Meet's reCAPTCHA textarea is the only one, and it is never the chat box", () => {
  assert.equal(pickChatBox([recaptcha]), -1);
  assert.equal(pickChatBox([{ ...recaptcha, visible: true }]), -1, "not even if it were on screen");
});

test("the chat box: the one in the chat panel, else the one labelled Send a message, else the only one on screen", () => {
  assert.equal(pickChatBox([recaptcha, ta({ ariaLabel: "Send a message" })]), 1);
  assert.equal(pickChatBox([recaptcha, ta({ ariaLabel: "Poslat zprávu" })]), 1, "the only visible one, whatever its language");
  assert.equal(pickChatBox([ta({ ariaLabel: "Notes" }), ta({ ariaLabel: "Zpráva", inChatPanel: true })]), 1);
  assert.equal(pickChatBox([ta({ ariaLabel: "Notes" }), ta({ ariaLabel: "send a message to everyone" })]), 1);
});

test("VennMeet's own fields and boxes that can't be told apart are never filled", () => {
  assert.equal(pickChatBox([ta({ ours: true })]), -1);
  assert.equal(pickChatBox([ta(), ta()]), -1, "two unlabelled boxes: unsure, so the applicant posts it");
  assert.equal(pickChatBox([ta({ visible: false, ariaLabel: "Send a message" })]), -1);
});

test("the box is filled only when chat is allowed and the applicant isn't typing", () => {
  assert.equal(chatBoxDecision({ disabled: false, value: "" }), "fill");
  assert.equal(chatBoxDecision({ disabled: false, value: "   " }), "fill");
  assert.equal(chatBoxDecision({ disabled: true, value: "" }), "disabled", "the host turned chat off");
  assert.equal(chatBoxDecision({ disabled: false, value: "Hi, can you hear m" }), "draft");
});

test("the send button is the one with the send icon", () => {
  assert.equal(isSendIcon("send"), true);
  assert.equal(isSendIcon(" send "), true);
  assert.equal(isSendIcon("sentiment_satisfied"), false);
  assert.equal(isSendIcon(null), false);
});

test("posted: the line is in the message list, or the box we filled is empty again", () => {
  const line = "Just so you know: I'm using an AI assistant (VennMeet).";
  assert.equal(postedConfirmed(line, line, `You\n10:02\n  just so you know: I'm using an AI   assistant (VennMeet).`), true);
  assert.equal(postedConfirmed("", line, ""), true);
  assert.equal(postedConfirmed(line, line, "Jana: Hello!"), false, "still in the box, not in the list");
});
