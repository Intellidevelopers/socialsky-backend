# SocialSky Backend

Scalable Go backend architecture for SocialSky.

## Structure

- `cmd/api`: Application entry point.
- `internal/`: Main backend business logic.
- `internal/shared/`: Reusable components (database, cache, etc.).

## Getting Started

1. Install dependencies: `go mod tidy`
2. Run the server: `go run cmd/api/main.go`
