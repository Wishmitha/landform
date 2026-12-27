"""Offline statement-selection regressions. No network access."""

from rivers import measurement


def statement(amount, unit="Q828224", rank="normal", **extra):
    return (
        dict(
            id="fixture",
            rank=rank,
            mainsnak={
                "datavalue": {
                    "value": {
                        "amount": str(amount),
                        "unit": "http://www.wikidata.org/entity/" + unit,
                    }
                }
            },
            references=[{"snaks": {"P854": []}}],
        )
        | extra
    )


def length(*statements):
    match = measurement({"P2043": statements})
    return match[0] if match else None


assert length(statement(1500, "Q11573")) == 1.5
assert length(statement(5, "Q253276")) == 8.047
assert length(statement(12), statement(12000, "Q11573")) == 12
assert length(statement(125), statement(100)) is None
assert length(statement(125), statement(100, rank="preferred")) == 100
assert length(statement(100, rank="deprecated")) is None
assert length(statement(100, qualifiers={"P518": []})) is None
assert length(statement(100, references=[{"snaks": {"P143": []}}])) is None
assert length(statement(100, "unknown")) is None
assert length() is None
