import json
import random

import pytest

from app.build.deep_json import load_json


def nested_tree(depth: int) -> str:
    return '{"tree":' + '{"name":"n","children":[' * depth + '{"name":"t"}' + "]}" * depth + "}"


@pytest.mark.parametrize("depth", [500, 2_000, 50_000])
def test_a_tree_deeper_than_the_standard_parser_can_follow_is_read(depth):
    tree = load_json(nested_tree(depth))["tree"]

    levels = 0
    while "children" in tree:
        tree = tree["children"][0]
        levels += 1
    assert (levels, tree) == (depth, {"name": "t"})


@pytest.mark.parametrize(
    "text",
    [
        '{"a": [1, -2.5e-3, 3E+2, 0, true, false, null], "b": {}, "c": [], "d": ""}',
        '"Hà_Nội \\u00e0 \\" \\\\ \\n \\t \\ud83e\\udd9f"',
        '[[[]], [{}], {"k": [[1]]}]',
        '  {  "x"  :  1  ,  "y" : [ 2 , 3 ] }  ',
        "123",
        "-0.0",
        '"S0000001"',
    ],
)
def test_the_result_is_what_the_standard_parser_gives(text):
    assert load_json(text, force_iterative=True) == json.loads(text)


def random_document(generator: random.Random, depth: int = 0):
    kind = generator.choice(["object", "array", "string", "number", "literal"] if depth < 6 else ["string", "number"])
    if kind == "object":
        return {
            f"k{generator.randint(0, 99)}é": random_document(generator, depth + 1)
            for _ in range(generator.randint(0, 4))
        }
    if kind == "array":
        return [random_document(generator, depth + 1) for _ in range(generator.randint(0, 4))]
    if kind == "string":
        return "".join(generator.choice('ab"\\\n\té😀') for _ in range(generator.randint(0, 6)))
    if kind == "number":
        return generator.choice([generator.randint(-(10**6), 10**6), generator.uniform(-1e6, 1e6), 0.1234567])
    return generator.choice([True, False, None])


@pytest.mark.parametrize("seed", range(50))
def test_random_documents_read_back_the_same(seed):
    document = random_document(random.Random(seed))
    for text in (json.dumps(document), json.dumps(document, ensure_ascii=False, indent=2)):
        assert load_json(text, force_iterative=True) == document


@pytest.mark.parametrize("text", ['{"a": 1', "[1, 2", '{"a" 1}', "[1,]", "tru", '{"a": 1} x', ""])
def test_broken_json_is_refused_like_the_standard_parser_would(text):
    with pytest.raises(ValueError):
        load_json(text, force_iterative=True)
