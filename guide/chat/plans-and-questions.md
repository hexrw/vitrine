---
title: Plans and questions
summary: Answer the questions a session asks and approve or send back its plan, from the chat.
section: The chat view
order: 340
keywords: [question, answer, choose, options, plan, approve plan, plan mode, keep planning, ask user, multiple choice]
---

## A question

When Claude asks you something with choices, the chat shows it as a card. With the cursor in no field each choice shows its number, and 1 to 9 choose one.

1. Choose an answer, or several where it says **Choose any**.
2. Or choose **Something else** and type **Your own answer**.
3. Press **Send answers**. With several questions, the words beside it say how many are answered and which are left.

You can change an answer later: open the answered card and press **Change answer** ([Change an answer you gave](../todo/to-do-and-questions.md#change-an-answer-you-gave)).

To leave it unanswered, press **Skip the question…**; you can say why, and Claude reads it.

## A plan to approve

In plan mode, Claude shows its plan as a card: "Claude has a plan for you to approve". A long plan fades at the bottom of its box: scroll it, or press **Read the whole plan** for a wide window with the same buttons.

- **Approve**, choosing under **Then** how it carries on (for example accepting edits, or asking before each). On a paired device it carries on asking before edits: **Auto** and accepting edits are chosen at the Mac.
- Or **Keep planning…**: write **What to change**, and Claude plans again.

A plan that asks for permissions of its own lists them over the buttons, under "The plan asks for these permissions:". Approving the plan does not promise them: Claude Code decides whether they apply, and asks you again where they do not.

## Good to know

- On a phone the card is a sheet you can put away with **Later** and bring back from the line above the message box ([Vitrine on a phone](../remote/vitrine-on-a-phone.md#when-a-session-waits-on-you)).
- The terminal shows the same question or plan; the first answer counts.
- Questions and plans are never accepted by themselves, whatever the settings.
- An MCP server can ask you something too, in a session that runs through the Agent SDK ([Answer an MCP server's question](../sessions/run-without-a-terminal.md#answer-an-mcp-servers-question)).
- In such a session a card also asks what to do [when the model refuses to answer](../sessions/run-without-a-terminal.md#when-the-model-refuses-to-answer).
- Questions a session asks through Vitrine's own question tool also show in To do, where you can answer them later ([To do and questions](../todo/to-do-and-questions.md)).
- When Claude Code shows a screen of its own the chat cannot draw, the chat says "Claude Code asks you something in the terminal": press **Open the terminal**, answer there, then **Back to the chat**.
