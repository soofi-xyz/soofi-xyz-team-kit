# Diagrams with Mermaid

Console's `MermaidDiagram` takes any Mermaid source and draws it in the design
system's font and colors, light and dark. Every Mermaid diagram type is supported:
flowchart, swimlane, sequence, class, state, ER, gantt, timeline, gitGraph, mindmap,
journey, kanban, architecture, C4, block, sankey, treemap, quadrant, radar, XY, pie,
venn, JSON, ZenUML and the rest of Mermaid's list. Never tell a person that a type is not
available, or send `chandelure` a component request for a diagram, before trying it.

```tsx
<MermaidDiagram
  label="Address validation, from sync to write-back"
  caption="Gold waits on an answer; dashed is not built yet."
  code={`flowchart LR
  sync[Interprose sync]:::wait --> check[Check format]:::iris --> store[Store score]:::go`}
/>
```

`label` is what a screen reader says; `caption` is optional. A source that does not
parse shows "Diagram could not be drawn" and Mermaid's message on the page.

## Read the syntax first

Do not write a diagram type from memory; Mermaid 13 changed several.

1. `curl -sL https://mermaid.js.org/llms.txt` lists every page with one line on what
   the type is for. Choose the type there.
2. `curl -sL https://mermaid.js.org/syntax/<page>.md` is that page as plain Markdown,
   for example `flowchart.md`, `swimlanes.md`, `sequenceDiagram.md` or `gantt.md`.
   Start from its first example. `intro/syntax-reference.md` covers quoting and
   `intro/common-label-handling.md` covers labels and line breaks.
3. The site documents the newest Mermaid. When a page describes something the app's
   version refuses, read the page at that version:
   `https://raw.githubusercontent.com/mermaid-js/mermaid/mermaid@13.0.0/packages/docs/syntax/<page>.md`.

## Which version an app has

The Mermaid version comes with `@prism/console-app-kit`; an app never installs
`mermaid` itself.

| App kit | Mermaid | What to know |
| --- | --- | --- |
| 1.86.0 and later | 13 | Every type, in the design system's colors. |
| 1.81.0 to 1.85.x | 12.4.1 | Write `swimlane-beta`, not `swimlane`. ZenUML does not draw. Only flowchart, swimlane, sequence and state are dependable: gantt, gitGraph, timeline, architecture, class and ER edges and many others draw as black shapes. |
| Before 1.81.0 | none | No `MermaidDiagram`. |

For a type the app's version draws badly, move the app to a later app kit when the
registry has one and the work allows it. In an Edit Mode turn the kit moves only as
[the kit bump](edit-mode.md#bump-the-app-kit-when-the-registry-lacks-its-version)
allows; otherwise use a flowchart and say why.

## Direction

A person who asks for a horizontal diagram wants one of these:

- `flowchart LR`: steps run left to right, and each `subgraph` is a box. Changing `TB`
  to `LR` turns an existing vertical flowchart on its side.
- `swimlane LR`: each top-level `subgraph` is a full-width lane, stacked, with steps
  running left to right. Use it when the point is who or what does each step.

A wide diagram scrolls sideways inside its frame. Keep labels to a few words, and split
a flow of more than about 15 steps.

## Colors

Colors have meanings and come only from the design system. In a flowchart, swimlane,
state or class diagram, add a tone to a node:

| Tone | Means |
| --- | --- |
| none | an ordinary step |
| `:::iris` | what the reader acts on or should look at |
| `:::go` | cleared, done |
| `:::wait` | waiting on a person or an answer |
| `:::stop` | stopped, refused |
| `:::muted` | not built, optional or out of scope (dashed) |

Do not write `style`, `classDef`, `linkStyle`, `theme` or `themeVariables`: Console
replaces their colors with its own. In C4 leave out `UpdateElementStyle` and
`UpdateRelStyle`, which it does not replace: they are unreadable in dark mode.
Say in `caption` what each tone used means.

## What does not work

- **Links and `click`.** They are removed. Put a `Link` or `Button` beside the diagram.
- **Mermaid plugins.** `layout: elk` and `grid` fall back to the default layout; icon
  packs (`logos:`, `fa:`) and math (`$$`) are not drawn. Architecture's built-in icons are.
- **Live data.** Build `code` from rows only when their text is safe to print; quote
  every label (`id["text"]`). For numbers use the chart components, not `pie` or
  `xychart`.

Look at the diagram in the local run, in light and dark, before showing it to anyone.
