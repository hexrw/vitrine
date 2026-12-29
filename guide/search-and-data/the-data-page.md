---
title: The Data page
summary: Look into the tables of Vitrine's own database, or ask it a question in SQL, without changing anything.
section: Search, days and data
order: 1650
keywords: [data page, database, tables, rows, sql, query, sqlite, raw data, export json, look inside]
---

**Data** shows every table of Vitrine's store as it is. It only reads. It is for the curious and for finding out what went wrong; you need it for nothing else.

1. In Advanced mode, on the Mac, open **Data**: G then A, or the palette (⌘K). A paired device cannot open it.
2. Choose a table at the left. "Find in text columns" finds rows by a word, and a column's filter compares its values.
3. Open a row to see all of it with the rows that belong to it. It can be copied as JSON.

The SQL tab takes one `SELECT` at a time and stops it after 5 seconds. In a terminal: `vitrine sql "SELECT name, project FROM sessions LIMIT 5"`. What you have written and not sent is not read there.

To take your data elsewhere, make a [backup](backup-and-restore.md).
