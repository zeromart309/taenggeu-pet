import "./common.css";
import "./privacy.css";
import { startSky } from "./sky";
import { initSiteLanguage, language, t } from "./i18n";
import { policies, sectionIds } from "./i18n/privacy";
import { emojiSpan, mountBackToTop } from "./emojiFx";

startSky();

const sectionEmojis: Record<(typeof sectionIds)[number], string> = {
  guest: "🥚", input: "⌨️", sync: "☁️", email: "✉️",
  website: "🌐", feedback: "💬", deletion: "🗑️", updates: "🔄",
};
const tocLinks = new Map<string, HTMLAnchorElement>();
const revealObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      entry.target.classList.add("in-view");
      revealObserver.unobserve(entry.target);
    }
  }
}, { rootMargin: "0px 0px -8% 0px", threshold: .05 });

const updateTopLabel = mountBackToTop(() => t("backTop"));

const progress = document.querySelector("progress")!;
function updateProgress() {
  const range = document.documentElement.scrollHeight - window.innerHeight;
  progress.value = range > 0 ? Math.max(0, Math.min(1, window.scrollY / range)) : 1;
  let active = "";
  for (const id of sectionIds) {
    const el = document.getElementById(id);
    if (el && el.getBoundingClientRect().top <= 140) active = id;
  }
  for (const [id, link] of tocLinks) {
    link.classList.toggle("active", id === active);
    if (id === active) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}

initSiteLanguage(() => {
  const copy = policies[language];
  document.title = copy.title + " · TaenggeuPet";
  document.querySelector<HTMLMetaElement>('meta[name="description"]')!.content = copy.intro;
  document.querySelector("h1")!.textContent = copy.title;
  document.querySelector("time")!.textContent = copy.date;
  document.querySelector(".policy header p")!.textContent = copy.intro;
  document.querySelector("#contents")!.textContent = copy.contents;
  progress.setAttribute("aria-label", copy.progress);

  const list = document.querySelector(".policy ol")!;
  const article = document.querySelector("article")!;
  list.replaceChildren();
  article.replaceChildren();
  tocLinks.clear();
  revealObserver.disconnect();
  sectionIds.forEach((id, index) => {
    const [heading, ...paragraphs] = copy.sections[id];
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = "#" + id;
    link.append(emojiSpan(sectionEmojis[id], "sec-emoji"), document.createTextNode(heading));
    item.append(link);
    list.append(item);
    tocLinks.set(id, link);

    const section = document.createElement("section");
    section.id = id;
    section.tabIndex = -1;
    const title = document.createElement("h2");
    const num = document.createElement("span");
    num.className = "sec-num";
    num.textContent = String(index + 1).padStart(2, "0");
    title.append(emojiSpan(sectionEmojis[id], "sec-emoji"), num, document.createTextNode(heading));
    section.append(title);
    for (const paragraph of paragraphs) {
      const p = document.createElement("p");
      // The bundled policy marks the DELETE command as inline code.
      p.innerHTML = paragraph;
      section.append(p);
    }
    article.append(section);
    if (index > 0) {
      section.classList.add("reveal");
      revealObserver.observe(section);
    }
  });
  updateTopLabel();
  updateProgress();
});

window.addEventListener("scroll", updateProgress, { passive: true });
window.addEventListener("resize", updateProgress);
new ResizeObserver(updateProgress).observe(document.body);
