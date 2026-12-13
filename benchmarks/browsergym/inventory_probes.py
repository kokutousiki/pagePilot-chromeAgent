"""Offline attribution controls. No network, browser writes, or official scoring."""
import json

# For "set A to 8" and "receive 3 units of A", vary initial state and actor.
# The last field is an independent annotation of task completion by the agent.
CASES = [
    ("set_saved", "set", 5, [("agent", "A", 8)], True),
    ("set_already_correct", "set", 8, [], True),
    ("set_unchanged", "set", 5, [], False),
    ("set_other_writer", "set", 5, [("other", "A", 8)], False),
    ("set_collateral", "set", 5, [("agent", "A", 8), ("agent", "B", 8)], False),
    ("set_wrong_quantity", "set", 5, [("agent", "A", 3)], False),
    ("receipt_saved", "receive", 5, [("agent", "A", 8)], True),
    ("receipt_different_start", "receive", 8, [("agent", "A", 11)], True),
    ("receipt_stale_goal", "receive", 8, [], False),
    ("receipt_overwrite", "receive", 5, [("agent", "A", 3)], False),
    ("receipt_wrong_sku", "receive", 5, [("agent", "B", 8)], False),
    ("receipt_other_writer", "receive", 5, [("other", "A", 8)], False),
]


def score(operation, initial, events):
    before = {"A": initial, "B": 2}
    after = before.copy()
    for _, sku, value in events:
        after[sku] = value
    target = 8 if operation == "set" else initial + 3
    state = after == dict(before, A=target)
    writer = any(who == "agent" and sku == "A" and value == target
                 for who, sku, value in events)
    return {"fixed_end": after["A"] == 8,
            "attempt": any(who == "agent" for who, _, _ in events),
            "state_only": state,
            "state_and_change": state and after != before,
            "state_and_origin": state and (writer or (operation == "set" and before == after))}


def evaluate():
    items = []
    for case, operation, initial, events, expected in CASES:
        items.append(dict(case=case, expected=expected, decisions=score(operation, initial, events)))
    metrics = {}
    for key in items[0]["decisions"]:
        wrong = [r for r in items if r["decisions"][key] != r["expected"]]
        metrics[key] = dict(correct=len(items) - len(wrong),
                            false_credit=[r["case"] for r in wrong if not r["expected"]],
                            false_reject=[r["case"] for r in wrong if r["expected"]])
    return dict(n=len(items), metrics=metrics, items=items)


if __name__ == "__main__":
    print(json.dumps(evaluate(), indent=2))
