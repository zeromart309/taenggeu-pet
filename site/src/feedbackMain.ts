import "./common.css";
import "./privacy.css";
import "./feedback.css";
import { startSky } from "./sky";
import { initSiteLanguage, language } from "./i18n";
import { feedbackText, type FeedbackKey } from "./i18n/feedback";

type Turnstile = {
  render(container: HTMLElement, options: {
    sitekey: string;
    action: string;
    language: string;
    size: string;
    theme: string;
    callback(token: string): void;
    "expired-callback"(): void;
    "error-callback"(): boolean;
    "timeout-callback"(): void;
    retry: string;
  }): string;
  reset(id: string): void;
  remove(id: string): void;
};

const preview = import.meta.env.DEV;
const api = "/api/feedback";
const form = document.querySelector("form")!;
const fields = form.querySelector("fieldset")!;
const message = form.querySelector("textarea")!;
const email = form.querySelector<HTMLInputElement>("#email")!;
const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!;
const retry = form.querySelector<HTMLButtonElement>("#retry")!;
const status = form.querySelector('[role="status"]')!;
const challenge = document.querySelector<HTMLElement>("#challenge")!;
const success = document.querySelector("section")!;
const copy = (key: FeedbackKey) => feedbackText(language, key);

let token = "";
let widget: string | undefined;
let turnstile: Turnstile | undefined;
let sending = false;
let problem: FeedbackKey | undefined;
let requestId = "";
let requestLocale = language;
let verificationFailed = false;

function updateState() {
  const waiting = !preview && !token;
  submit.disabled = sending || waiting;
  submit.textContent = copy(sending ? "sending" : preview ? "simulate" : "send");
  retry.hidden = !verificationFailed || sending;
  status.textContent = sending ? "" : verificationFailed ? copy("verifyError")
    : problem ? copy(problem) : waiting ? copy("verifying") : "";
  status.classList.toggle("error", verificationFailed || !!problem);
  document.querySelector("#count")!.textContent = message.value.length + " / " + message.maxLength;
}

function loadTurnstile(): Promise<Turnstile> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("Turnstile unavailable"));
    };
    const timer = window.setTimeout(fail, 15000);
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timer);
      const client = (window as Window & { turnstile?: Turnstile }).turnstile;
      if (client) resolve(client);
      else fail();
    };
    document.head.append(script);
  });
}

function verificationError() {
  token = "";
  verificationFailed = true;
  updateState();
  return true;
}

async function verify() {
  if (preview) return;
  token = "";
  verificationFailed = false;
  updateState();
  try {
    if (turnstile && widget !== undefined) {
      turnstile.reset(widget);
      return;
    }
    const response = await fetch(api, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error();
    const { siteKey } = await response.json();
    if (typeof siteKey !== "string" || !siteKey.trim()) throw new Error();
    turnstile ??= await loadTurnstile();
    widget = turnstile.render(challenge, {
      sitekey: siteKey,
      action: "feedback",
      language,
      size: "flexible",
      theme: document.documentElement.dataset.theme === "night" ? "dark" : "light",
      retry: "never",
      callback(value) {
        if (!value || value.length > 2048) return verificationError();
        token = value;
        verificationFailed = false;
        updateState();
      },
      "expired-callback": verificationError,
      "error-callback": verificationError,
      "timeout-callback": verificationError,
    });
  } catch {
    widget = undefined;
    verificationError();
  }
}

fields.addEventListener("input", () => {
  requestId = "";
  problem = undefined;
  updateState();
});
retry.addEventListener("click", verify);

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (sending || (!preview && !token)) return;
  const text = message.value.trim();
  const address = email.value.trim();
  if (!text || message.value.length > message.maxLength) {
    problem = "invalidMessage";
    message.focus();
    updateState();
    return;
  }
  if (address && (!email.validity.valid || address.length > email.maxLength || !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address))) {
    problem = "invalidEmail";
    email.focus();
    updateState();
    return;
  }

  const category = fields.querySelector<HTMLInputElement>("input:checked")!.value;
  sending = fields.disabled = true;
  problem = undefined;
  updateState();
  try {
    if (!preview) {
      if (!requestId || requestLocale !== language) {
        requestId = crypto.randomUUID();
        requestLocale = language;
      }
      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, message: text, email: address, locale: language, token, id: requestId }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.status !== 200 && response.status !== 201) {
        problem = response.status === 400 ? "invalid" : response.status === 403 ? "verifyError"
          : response.status === 429 ? "limited" : "unavailable";
        return;
      }
      const result = await response.json();
      if (result.ok !== true || result.id !== requestId) throw new Error();
      success.querySelector("code")!.textContent = result.id;
    }
    form.hidden = true;
    form.reset();
    success.hidden = false;
    success.focus();
  } catch {
    problem = "unavailable";
  } finally {
    sending = fields.disabled = false;
    if (problem) void verify();
    else if (widget !== undefined) turnstile?.remove(widget);
  }
});

startSky();
document.querySelector<HTMLElement>("#preview")!.hidden = !preview;
document.querySelector<HTMLElement>(".notice span")!.hidden = preview;
initSiteLanguage(() => {
  document.title = copy("title") + " · TaenggeuPet";
  document.querySelector<HTMLMetaElement>('meta[name="description"]')!.content = copy("intro");
  document.querySelectorAll<HTMLElement>("[data-copy]").forEach(element => {
    element.textContent = copy(element.dataset.copy as FeedbackKey);
  });
  message.placeholder = copy("hint");
  success.querySelector("h2")!.textContent = copy(preview ? "simulated" : "thanks");
  success.querySelector("p")!.textContent = copy(preview ? "preview" : "receipt");
  updateState();
});
if (!preview) void verify();
