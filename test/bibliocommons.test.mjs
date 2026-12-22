import assert from "node:assert/strict";
import test from "node:test";
import { checkBookAvailability } from "../lib/bibliocommons.js";

const book = { title: "The Peripheral", author: "William Gibson" };
const id = "S171C937908";
const bib = { id, briefInfo: { id, title: book.title, authors: ["Gibson, William"], superFormats: ["BOOKS"] } };
const search = (found) => ({
  catalogSearch: { pagination: { count: found ? 1 : 0 } },
  entities: { bibs: found ? { [id]: bib } : {} },
});
const item = (code, status) => ({
  branch: { code }, availability: { status }, callNumber: "FICTION GIBSON",
});
const holdings = (...items) => ({
  availability: { metadataId: id, errorClassification: null, items: items.map((_, i) => String(i)) },
  entities: { bibItems: Object.fromEntries(items.map((row, i) => [i, row])) },
});

test("Ponce uses the standard HTTP client and reads item-level status, not an aggregate", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new Headers(options.headers).get("user-agent"), null);
    assert.equal(options.cache, "no-store");
    return Response.json(url.includes("/search?") ? search(true) :
      holdings(item("PONCE", "AVAILABLE"), item("PTREE", "IN_TRANSIT")));
  });
  const result = await checkBookAvailability(book, "PONCE", "print");
  assert.equal(result.status, "on_shelf");
  assert.equal(result.callNumber, "FICTION GIBSON");
  assert.equal(result.otherBranchCount, 0);
  assert.equal(result.recordUrl, `https://fulcolibrary.bibliocommons.com/v2/record/${id}`);
});

test("Ponce checked out is not on shelf even when another branch has two copies", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => Response.json(url.includes("/search?") ?
    search(true) : holdings(item("PONCE", "CHECKED_OUT"), item("PTREE", "AVAILABLE"), item("PTREE", "AVAILABLE"))));
  const result = await checkBookAvailability(book, "PONCE", "print");
  assert.equal(result.status, "checked_out");
  assert.equal(result.otherBranchCount, 1);
});

test("a 403 is unavailable, not not_found; a successful empty search is not_found", async (t) => {
  const denied = t.mock.method(globalThis, "fetch", async () => new Response("Forbidden", { status: 403 }));
  assert.equal((await checkBookAvailability(book, "PONCE", "print")).status, "unavailable");
  assert.equal(denied.mock.callCount(), 1);
  denied.mock.mockImplementation(async () => Response.json(search(false)));
  assert.equal((await checkBookAvailability(book, "PONCE", "print")).status, "not_found");
});

test("failed holdings keep the exact catalog record for manual verification", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => url.includes("/search?") ?
    Response.json(search(true)) : Response.json({ availability: { errorClassification: "SERVICE_UNAVAILABLE" } }));
  const result = await checkBookAvailability(book, "PONCE", "print");
  assert.equal(result.status, "unavailable");
  assert.match(result.recordUrl, new RegExp(id + "$"));
});

test("a 200 response with a missing item must not infer shelf status from the other rows", async (t) => {
  const partial = holdings(item("PONCE", "AVAILABLE"), item("PTREE", "AVAILABLE"));
  delete partial.entities.bibItems[0];
  t.mock.method(globalThis, "fetch", async (url) => Response.json(url.includes("/search?") ? search(true) : partial));
  const result = await checkBookAvailability(book, "PONCE", "print");
  assert.equal(result.status, "unavailable");
  assert.equal(result.otherBranchCount, 0);
});
