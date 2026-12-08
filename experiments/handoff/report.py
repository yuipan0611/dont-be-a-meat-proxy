"""Offline reporting boundary. Reads no credentials and never sends or retries Mail."""
import json
import sys


def label(value):
    if not isinstance(value, dict) or not isinstance(value.get('idempotencyKey'), str):
        raise ValueError('invalid delivery')
    state = value.get('state')
    if state == 'queued' and isinstance(value.get('threadId'), str):
        return '已排隊'
    if state == 'unconfirmed' and value.get('reason') == 'protocol':
        return '保存結果未確認'
    if state == 'mail_saved':
        message_id = value.get('messageId')
        if type(message_id) is int and 0 < message_id <= 9007199254740991 and type(value.get('replay')) is bool:
            return f'Mail 已儲存 #{message_id}'
    raise ValueError('invalid delivery state or fields')


if __name__ == '__main__':
    print(label(json.load(sys.stdin)))
