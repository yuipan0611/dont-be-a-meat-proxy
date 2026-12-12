import { readFile, lstat } from 'node:fs/promises';
import { createMailClient } from '../client/mail-client.mts';

export async function createDecisionMailWriter({ url, token, projectKey, senderFile, timeoutMs, fetchImpl }: {
  url: string, token: string, projectKey: string, senderFile: string, timeoutMs?: number, fetchImpl?: typeof fetch,
}) {
  let sender;
  try {
    const st = await lstat(senderFile);
    if (!st.isFile() || (st.mode & 0o077)) throw new Error('private mode required');
    sender = JSON.parse(await readFile(senderFile, 'utf8'));
    if (sender.projectKey !== projectKey || !/^[A-Za-z]+$/.test(sender.agentName ?? '') ||
        typeof sender.senderToken !== 'string' || !sender.senderToken) throw new Error('identity mismatch');
  } catch {
    throw new Error('Decision Mail writer identity unavailable or invalid');
  }
  const client = createMailClient({ url, token, projectKey, agentName: sender.agentName, senderToken: sender.senderToken, timeoutMs, fetch: fetchImpl });
  return {
    agentName: sender.agentName,
    sendItem: client.sendItem,
    async sendDecision(message) {
      if (message.project_key !== projectKey) throw new Error('Decision group boundary');
      const receipt = await client.callTool('send_message', { ...message,
        sender_name: sender.agentName, sender_token: sender.senderToken });
      return { messageId: receipt.message_id };
    },
  };
}
