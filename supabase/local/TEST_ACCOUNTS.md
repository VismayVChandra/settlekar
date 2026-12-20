# Local test accounts

These exist only in a browser's local database (local mode, no Supabase keys). They are test
values for this app on localhost and are not real credentials for anything.

| Name   | Email               | Password       |
| ------ | ------------------- | -------------- |
| Vismay | vismay@local.test   | localtest123   |
| Arjun  | arjun@local.test    | localtest123   |
| Priya  | priya@local.test    | localtest123   |

To reset local data: browser DevTools → Application → IndexedDB → delete `/pglite/settlekar-local`,
and clear the site's localStorage.
