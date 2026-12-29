# AI Collections Agent for Xero

Sends staged Xero payment reminders, sorts the replies and pauses reminders for disputes and payment promises.

Built by Divine Iweajunwa with **Claude Code** and **n8n**.

## How it works

**Every weekday at 9:** reads authorised sales invoices from Xero that are due within 3 days or overdue, groups them per customer and picks the stage: courtesy, first, second, final, or escalate (45+ days, no email: the controller calls).
- Claude writes one reminder per customer with every invoice, amount, due date and Xero payment link; a checker blocks the email if any number or link is missing or it mentions fees or legal action
- each invoice gets each stage once (data table **Collections log**); open disputes and payment promises pause reminders (**Collection holds**)
- Slack digest: who needs a call, reminders held back, paused accounts

**Every 15 minutes:** unread replies from customers in the log are sorted by Claude: already paid, promise to pay (pauses until that date), dispute (pauses until closed), question. Each one is posted to Slack and marked read.

## Flow

Pink steps start the workflow. Orange steps use AI.

```mermaid
flowchart TD
  n1(["Every weekday at 9"]):::trigger
  n2(["Run by hand"]):::trigger
  n3(["Every 15 minutes"]):::trigger
  n4["Settings"]
  n5["Create log table"]
  n6["Create holds table"]
  n7{"Reply check?"}
  n8["Xero: invoices due"]
  n9["Xero: customer contacts"]
  n10["Collections log"]
  n11["Open holds"]
  n12["Plan reminders"]
  n13{"Anything to send?"}
  n14["Invoices to remind"]
  n15["Xero: online invoice link"]
  n16["Write requests"]
  n17["Claude: write reminder"]:::ai
  n18["Check reminder"]
  n19{"Passed checks?"}
  n20["Outlook: send reminder"]
  n21["Record send"]
  n22["Log rows"]
  n23["Save to log"]
  n24["Daily digest"]
  n25["Slack: post digest"]
  n26["Outlook: unread replies"]
  n27["Log for replies"]
  n28["Replies to sort"]
  n29["Claude: sort reply"]:::ai
  n30["Act on reply"]
  n31{"Pause reminders?"}
  n32["Hold row"]
  n33["Save hold"]
  n34["Reply alerts"]
  n35["Slack: reply alert"]
  n36["Outlook: mark as read"]
  n1 --> n4
  n2 --> n4
  n3 --> n4
  n4 --> n5
  n5 --> n6
  n6 --> n7
  n7 -->|yes| n26
  n7 -->|no| n8
  n8 --> n9
  n9 --> n10
  n10 --> n11
  n11 --> n12
  n12 --> n13
  n13 -->|yes| n14
  n13 -->|no| n24
  n14 --> n15
  n15 --> n16
  n16 --> n17
  n17 --> n18
  n18 --> n19
  n18 --> n24
  n19 -->|yes| n20
  n20 --> n21
  n21 --> n22
  n22 --> n23
  n24 --> n25
  n26 --> n27
  n27 --> n28
  n28 --> n29
  n29 --> n30
  n30 --> n31
  n30 --> n34
  n30 --> n36
  n31 -->|yes| n32
  n32 --> n33
  n34 --> n35
  classDef trigger fill:#fde8e4,stroke:#ea4b71,color:#1f1f1f
  classDef ai fill:#f6e7d8,stroke:#d97757,color:#1f1f1f
```

## Connections it needs

| Credential | n8n type | Used by |
| --- | --- | --- |
| Xero (client organisation) | Xero OAuth2 | Xero: invoices due, Xero: customer contacts, Xero: online invoice link |
| Claude API key (x-api-key) | Header Auth | Claude: write reminder, Claude: sort reply |
| Microsoft Outlook (AR mailbox) | Microsoft Outlook OAuth2 | Outlook: send reminder, Outlook: unread replies, Outlook: mark as read |
| Slack bot token (Bearer) | Header Auth | Slack: post digest, Slack: reply alert |

## Setup

1. Download [`workflow.json`](workflow.json).
2. In n8n, create a new workflow, open the **⋯** menu and choose **Import from file**.
3. Open each step that is missing a credential and choose your own.
4. Open the **Settings** step and replace the sample company details, ids and limits.
5. Use the **Run by hand** trigger to start it once without waiting for the schedule.
6. Check the results, then switch the workflow on.

**What to prepare:** Xero OAuth2 + tenant id, Outlook OAuth2 (AR mailbox), Slack bot token, Claude key. Close a dispute by setting its hold to *closed*.

The workflow was built on n8n 2.50. It comes switched off, with sample company details and no saved credentials.

## Code and tests

| File | What is in it |
| --- | --- |
| [`workflow.json`](workflow.json) | The importable workflow (36 steps) |
| [`logic.js`](logic.js) | The functions inside the Code steps |
| [`test.js`](test.js) | 7 tests on fictional sample data, with mocked API answers |

```bash
npm install
npm test
```
