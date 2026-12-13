import { FirstLeadInteraction } from "./first-lead-interaction";
import { GarbageCollector } from "./garbage-collector";
import { Lead } from "./lead";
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

  const gc = new GarbageCollector();
  let lastLoc = "";

  onDomChange(document.body, () => {
    const parts = location.href.split("?")[0].split("/");
    const currentLoc = parts[3] + "/" + parts[4] + "/" + parts[5];

    if (currentLoc !== lastLoc) {
      lastLoc = currentLoc;
      gc.clean();

      switch (parts[3] + "/" + parts[4]) {
        case "leads/pipeline":
          window.setTimeout(() => gc.push(new Pipeline(+parts[5])), 1000);
          break;
        case "leads/detail":
          window.setTimeout(() => gc.push(new Lead(+parts[5])), 2000);
          break;
        case "contacts/detail":
          window.setTimeout(() => gc.push(new FirstLeadInteraction(+parts[5], "contacts")), 2000);
          break;
      }
    }
  });

  $('div.nav__menu__item[data-entity="leads"] > a').on("click", () => {
    const parts = location.href.split("?")[0].split("/");
    if (parts[3] === "leads" && parts[4] === "pipeline") {
      gc.clean();
      window.setTimeout(() => gc.push(new Pipeline(+parts[5])), 1000);
    }
  });

  $("div.n-avatar__overlay > svg, div.n-avatar__overlay > span").css(
    "filter",
    "sepia(1) hue-rotate(45deg) saturate(5)",
  );
})(window["jQuery"].noConflict(true));
