"""Start the HTTP server with raw access logging disabled."""

import argparse
import logging

import uvicorn


def main() -> None:
    """Run the canonical server command for local and managed deployments."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    options = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    uvicorn.run(
        "app.main:app",
        host=options.host,
        port=options.port,
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
