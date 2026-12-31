# Gateway

One entry point for all services of the house. The files in this folder are the ones that run in production; the
platform team changes them after a load check, because all services share the memory of the gateway.

`limits.json` has the largest body for each path, in MB (1 MB = 1024 * 1024 bytes). A larger request gets 413 and
never reaches the service. Services must not work around a limit; ask the platform team for a higher one.
