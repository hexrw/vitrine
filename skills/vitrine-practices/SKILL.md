---
name: vitrine-practices
description: Use when starting a piece of real work (a feature, a fix, a refactor), before building from a ticket or an issue, when something else turns up on the way (another bug, a doubt, work nobody asked for), when a change a person can see is finished, and before saying work is done. Five short working habits, each with its vitrine command and when to skip it.
---

# Working habits

Five habits that make finished work easy to trust, each one command. They are yours to judge: use what fits the work and skip the rest. Nothing checks that you did, and nothing stops you. How the records work in general is in the `vitrine-records` skill.

| When | Habit |
|---|---|
| Before building from a ticket | 1. Check what it says |
| Once the criteria are clear | 2. Say how each will be known to be met |
| A bug fix, or a new test | 3. See it fail first |
| Something else turns up | 4. Fix it, leave it or ask |
| A page changed | 5. Look at it wide and narrow |

## 1. Check what the ticket says

A ticket holds what its author believed when they wrote it. Before you build, pick out what it states as fact (what is broken and why, what exists, what is missing, its numbers) and look at the code, the data or the logs. Look, too, for something that already does the job. When other sessions work in the same repository, `vitrine worktrees --project . --conflicts` names the files more than one of them is changing. Record what changes what you build, and tell the user before you build on a claim that did not hold.

```bash
vitrine decision "PRJ-123 says every coupon fails; the code shows only percentage coupons do" \
  --finding --why "src/cart/total.ts rounds before it subtracts; fixed coupons are right"
```

Findings come first on the card and the page, before the choices built on them. Skip it when the request states no facts, or when you have just read the code it is about and nothing differs.

## 2. Say how each criterion will be known to be met

Write it with the criterion, ideally as a command, so that "done" is settled before the work starts. Then let the check itself close the criterion.

```bash
vitrine criterion "The total drops when a coupon is removed" --done-when "bun test tests/cart.test.ts passes"
vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts" --meets c1
```

`--meets c1,c2` when one check covers several. The criterion's line then names its check. One you mark met by hand reads "met, without a check": fine when that is the truth, and `vitrine mark c1 --na "why"` says why. Skip it for a change so small that its goal is its only criterion.

## 3. See it fail first

A test that was never seen failing may not reach the problem at all. Run it once without the fix, see it fail for the reason you expect, then run it with the fix.

```bash
vitrine verify "Coupon test" --how test --result passed --cmd "bun test tests/coupon.test.ts" \
  --red "without the fix: expected 35.70, got 42.00"
```

It is worth it for a bug fix and for a new test; it is not for a refactor that existing tests cover, for wording or styles, or where making it fail costs more than it tells you. Once is enough. A failing check recorded before the fix says the same without `--red`. Write only what you saw.

## 4. Something else on the way: fix it, leave it or ask

Fix it when it is part of the work, or the work needs it. When it is real but not part of the work, leave it and say so. Ask (`vitrine question`) only when it is serious and the user alone can decide. What is trivial, or only a suspicion, needs no record.

```bash
vitrine decision "The receipt e-mail rounds to whole numbers too" --out-of-scope \
  --why "a template of its own, not part of PRJ-123"
```

`vitrine verified` ends with these under "Left out", so your report says what was not done without being asked. Fixed after all: `vitrine mark d4 reversed`.

## 5. Look at a changed page wide and narrow

A change that looks right in a wide window often breaks in a narrow one. Before you call it finished, take both and look at them: text cut off, a page that scrolls sideways, buttons on top of each other.

```bash
vitrine shot http://localhost:3000/cart/42 -t "Cart after the coupon fix" \
  -c "The total stays on one line." --widths 1440,400 --for c1
```

Both land on the page side by side under one title. With a script, it runs once per width. Skip it when nothing visible changed, or when the page is only ever seen at one size. When the app cannot run here, say so: `vitrine verify "The cart on a phone" --not-verified --why "..."`.

## Before you say it is done

Run `vitrine verified` and read it as the user will: is each line true, does it say what was only read, and is what you left out in it? Then end your reply with it.
