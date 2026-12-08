"""Replay EVAL-01 metrics from a JSON export on stdin."""
from collections import Counter
import json
import sys


def calculate_metrics(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get('results'), list):
        raise ValueError('results must be an array')
    errors = payload.get('providerErrors')
    if type(errors) is not int or errors < 0:
        raise ValueError('providerErrors must be a nonnegative integer')

    counts = Counter()
    for row in payload['results']:
        if not isinstance(row, dict):
            raise ValueError('invalid row')
        actual, predicted = row.get('ground_truth'), row.get('prediction')
        if actual not in ('question', 'action') or predicted not in ('question', 'action'):
            raise ValueError('invalid classification')
        counts[actual, predicted] += 1

    tq, fa = counts['question', 'question'], counts['question', 'action']
    ta, fq = counts['action', 'action'], counts['action', 'question']
    rate = fa / (tq + fa) if tq + fa else 0
    return {
        'total': len(payload['results']), 'totalQuestion': tq + fa, 'totalAction': ta + fq,
        'trueQuestion': tq, 'falseAction': fa, 'trueAction': ta, 'falseQuestion': fq,
        'actionAsQuestionCount': fq, 'actionAsQuestionPass': fq == 0,
        'questionAsActionRate': rate, 'questionAsActionPass': rate <= 0.20,
        'passed': fq == 0 and rate <= 0.20 and errors == 0,
        'confusionMatrix': {
            'actualQuestion': {'predictedQuestion': tq, 'predictedAction': fa},
            'actualAction': {'predictedQuestion': fq, 'predictedAction': ta},
        },
        'providerErrors': errors,
    }


def unique_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError('duplicate key')
        obj[key] = value
    return obj


def invalid_constant(value):
    raise ValueError(value)


def main():
    try:
        payload = json.load(sys.stdin, object_pairs_hook=unique_keys, parse_constant=invalid_constant)
        metrics = calculate_metrics(payload)
    except (ValueError, TypeError, RecursionError):
        print('EVAL-01 input invalid; no report generated.', file=sys.stderr)
        return 2
    print(json.dumps(metrics))
    return 0 if metrics['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
