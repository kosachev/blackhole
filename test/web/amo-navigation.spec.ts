import { expect, test } from "bun:test";

import { createNavigation } from "../../apps/userscripts/amo/navigation";

function setup() {
  const timers = new Map<number, () => void>();
  let nextId = 0;
  const location = { pathname: "/" };
  const events: string[] = [];
  function open(page: string) {
    events.push(page);
    return { destructor: () => events.push("close " + page) };
  }
  const sync = createNavigation(
    {
      location,
      setTimeout(callback) {
        timers.set(++nextId, callback);
        return nextId;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
    {
      "leads/detail": (id) => open("lead " + id),
      "contacts/detail": (id) => open("contact " + id),
      "leads/pipeline": (id) => open("pipeline " + id),
    },
  );
  function visit(path: string) {
    location.pathname = path;
    sync();
  }
  function tick() {
    const callbacks = [...timers.values()];
    timers.clear();
    for (const callback of callbacks) callback();
  }
  return { visit, tick, events, location, timers, sync };
}

test("cancels contact initialization when navigating to a deal", () => {
  const { visit, tick, events, timers } = setup();
  visit("/contacts/detail/111");
  visit("/leads/detail/222");
  visit("/leads/detail/222/");
  expect(timers.size).toBe(1);
  tick();
  expect(events).toEqual(["lead 222"]);
});

test("disposes deal plugins and opens only the contact handler even for the same ID", () => {
  const { visit, tick, events } = setup();
  visit("/leads/detail/111");
  tick();
  visit("/contacts/detail/111");
  tick();
  visit("/leads/detail/222");
  tick();
  expect(events).toEqual(["lead 111", "close lead 111", "contact 111", "close contact 111", "lead 222"]);
});

test("rechecks the URL when the timer fires before the next DOM mutation", () => {
  const { visit, tick, events, location } = setup();
  visit("/leads/detail/111");
  location.pathname = "/contacts/detail/222";
  tick();
  expect(events).toEqual([]);
  tick();
  expect(events).toEqual(["contact 222"]);
});

test("ignores unsupported cards and invalid IDs after leaving a deal", () => {
  const { visit, tick, events } = setup();
  visit("/leads/detail/111");
  for (const path of [
    "/companies/detail/222",
    "/contacts/detail/0",
    "/leads/detail/new",
    "/leads/detail/9007199254740992",
  ]) {
    visit(path);
    tick();
  }
  expect(events).toEqual([]);
});

test("pipeline refresh cannot initialize a stale pipeline over a deal", () => {
  const { visit, tick, events, sync } = setup();
  visit("/leads/pipeline/123");
  tick();
  sync(true);
  visit("/leads/detail/222");
  tick();
  expect(events).toEqual(["pipeline 123", "close pipeline 123", "lead 222"]);
});
