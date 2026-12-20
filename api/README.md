# altenovo API

The Go backend for altenovo.com. Not started yet: this folder only holds the layout.

## Layout

| Folder        | Holds                                                          |
| ------------- | -------------------------------------------------------------- |
| `cmd/api/`    | `main.go`: reads the config and starts the server              |
| `internal/`   | application code; Go stops other modules from importing it     |
| `migrations/` | SQL files that create and change the database tables           |

Delete each `.gitkeep` once its folder has a real file.

## What the site expects

The blog page (`web/src/components/BlogView.svelte`) calls `GET {VITE_BLOG_API_URL}/posts`
and expects a JSON array, shown in the order it is returned:

```json
[
	{
		"slug": "hello-world",
		"title": "Hello, world",
		"summary": "One or two sentences for the list.",
		"date": "2026-12-19T00:00:00Z",
		"tags": ["go", "homelab"]
	}
]
```

- `tags` is optional; every other field is required.
- With no posts, return `[]`, not `null`. In Go, a nil slice encodes as `null`, which
  breaks the page.
