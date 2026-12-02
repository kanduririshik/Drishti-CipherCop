import logging
import sys


def configure_logging(level: int = logging.INFO) -> logging.Logger:
    """Configure structured standard-output logging for Centrix Sentinel."""
    formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)

    root_logger = logging.getLogger("centrix_sentinel")
    if not root_logger.handlers:
        root_logger.addHandler(handler)
    root_logger.setLevel(level)
    return root_logger


logger = configure_logging()
