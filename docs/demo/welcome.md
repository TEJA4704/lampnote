# A short tour of Lampnote

> **The idea:** your Markdown file is the truth. Lampnote only decorates it, and never changes a line you did not touch.

Write in one calm column. The symbols of Markdown hide while you read and return when the cursor is on them. **Bold**, *italic*, `code`, ==highlight== and [links](https://github.com/TEJA4704/lampnote) all show as you type.

## A plan for the week

| Day | Task | Hours | Done |
| :-: | ---- | ----: | :--: |
| Mon | Outline the report | 2 | ✅ |
| Tue | Collect the figures | 3 | ✅ |
| Wed | Write the first draft | 4 | ⬜ |
| Thu | Review with the team | 1 | ⬜ |

- [x] Tables are edited cell by cell
- [x] Charts can be drawn from a table
- [ ] Diagrams are edited by clicking them

## A diagram

```mermaid
flowchart LR
  A[Write] --> B{Review}
  B -->|changes| A
  B -->|ready| C[Share as PDF]
```

## Some maths

The roots of $ax^2 + bx + c = 0$ are

$$
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
$$

## Code

```python
def greet(name: str) -> str:
    """Return a friendly greeting."""
    return f"Hello, {name}!"
```

## Other languages

తెలుగు, हिन्दी, 日本語 and العربية sit in the same line without trouble.
