# Boards

Planning boards for teams. A board is in a workspace; what somebody may do there follows from their
membership.

A **membership** is one person in one workspace, with one role. People are often in several workspaces: a
consultant can be the owner of their own workspace and a viewer in the one of a client.

| Role     | view | edit | manage members |
| -------- | ---- | ---- | -------------- |
| `viewer` | yes  | no   | no             |
| `editor` | yes  | yes  | no             |
| `owner`  | yes  | yes  | yes            |

Somebody without a membership may do nothing in a workspace.

## Code

- `boards.members.MemberStore` reads and writes memberships in SQLite.
- `boards.access.AccessControl` answers whether somebody may do something, and is the only code that
  changes memberships. There is one `AccessControl` in a server process, and requests are handled one
  after the other.
- `boards.cache.TimedCache` keeps the roles that `AccessControl` has read for 60 seconds, at most 10,000 of
  them. A change made through `AccessControl` counts at once; one made by another server process counts
  after 60 seconds at the latest.
- `boards.service.BoardService` has the boards themselves.

Run the tests with `python3 -m unittest`.
