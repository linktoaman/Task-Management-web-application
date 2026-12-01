"""Provide assertions that remain active under Python optimization."""

from unittest import TestCase

import pytest


@pytest.fixture
def checks() -> TestCase:
    """Return standard-library assertion methods for pytest tests."""
    return TestCase()
