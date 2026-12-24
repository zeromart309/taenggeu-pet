import "./common.css";
import "./privacy.css";
import { startSky } from "./sky";
import { initSiteLanguage, language } from "./i18n";
import { policies, sectionIds } from "./i18n/privacy";

startSky();

const progress = document.querySelector("progress")!;
function updateProgress() {
  const range = document.documentElement.scrollHeight - window.innerHeight;
  progress.value = range > 0 ? Math.max(0, Math.min(1, window.scrollY / range)) : 1;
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
  sectionIds.forEach((id, index) => {
    const [heading, ...paragraphs] = copy.sections[id];
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = "#" + id;
    link.textContent = heading;
    item.append(link);
    list.append(item);

    const section = document.createElement("section");
    section.id = id;
    section.tabIndex = -1;
    const title = document.createElement("h2");
    title.textContent = (index + 1) + ". " + heading;
    section.append(title);
    for (const paragraph of paragraphs) {
      const p = document.createElement("p");
      // Only bundled policy copy contains markup (DELETE and the contact link).
      p.innerHTML = paragraph;
      section.append(p);
    }
    article.append(section);
  });
  updateProgress();
});

window.addEventListener("scroll", updateProgress, { passive: true });
window.addEventListener("resize", updateProgress);
new ResizeObserver(updateProgress).observe(document.body);
