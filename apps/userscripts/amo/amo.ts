import { FirstLeadInteraction } from "./first-lead-interaction";
import { Lead } from "./lead";
import { createNavigation } from "./navigation";
import { Pipeline } from "./pipeline";

console.warn("TEMPER MONKEY SCRIPT LOADED");

(($: JQueryStatic) => {
  function onDomChange(target: Node, callback: MutationCallback) {
    new MutationObserver(callback).observe(target, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }

  const sync = createNavigation(window, {
    "leads/detail": (id) => new Lead(id),
    "contacts/detail": (id) => new FirstLeadInteraction(id, "contacts"),
    "leads/pipeline": (id) => new Pipeline(id),
  });

  onDomChange(document.body, () => sync());
  window.addEventListener("popstate", () => sync());
  $('div.nav__menu__item[data-entity="leads"] > a').on("click", () => sync(true));
  sync();

  $("div.n-avatar__overlay > svg, div.n-avatar__overlay > span").css(
    "filter",
    "sepia(1) hue-rotate(45deg) saturate(5)",
  );
})(window["jQuery"].noConflict(true));
