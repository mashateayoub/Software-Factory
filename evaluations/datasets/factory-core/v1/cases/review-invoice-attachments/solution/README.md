# Invoice portal

The part of the invoicing service that customers use to look at their own invoices.

## Requests

Every request needs `Authorization: Bearer <session>`. Answers are JSON, except for attachments.

| Request                         | Answer                                                    |
| ------------------------------- | --------------------------------------------------------- |
| `GET /invoices`                 | the customer's invoices, newest first                     |
| `GET /invoices/:id`             | one invoice                                               |
| `GET /invoices/:id/files/:name` | an attachment, as a download; `:name` may have subfolders |

- `401 {"error":"sign in first"}`: no session, or one that is not known.
- `404 {"error":"not found"}`: it does not exist, or it belongs to another customer. The answer is the same
  on purpose, so nobody can find out which invoice numbers are in use.

## Files on disk

The back office stores the attachments of an invoice in a folder named after the invoice:

```
<attachments root>/INV-1001/delivery-note.pdf
<attachments root>/INV-1001/scans/page 1.png
<attachments root>/INV-1002/contract.pdf
```

Only the back office writes there, and it writes plain files and folders (no links).
