-- Older FTS5 rowids were allocated independently of items.id. Rebuild from
-- the catalog in the migration transaction before any direct rowid deletes.
DELETE FROM item_search;
INSERT INTO item_search(rowid, item_id, name, sort_title, parent_title, overview, genres, people)
SELECT i.id, i.id, i.name, i.sort_title, COALESCE(p.name, ''), COALESCE(m.overview, ''), COALESCE(m.genres, ''),
  COALESCE((SELECT group_concat(pp.name, ' ') FROM item_people ip JOIN people pp ON pp.id = ip.person_id WHERE ip.item_id = i.id), '')
FROM items i LEFT JOIN items p ON p.id = i.parent_id LEFT JOIN item_metadata m ON m.item_id = i.id
WHERE i.kind IN ('movie','series','episode');
