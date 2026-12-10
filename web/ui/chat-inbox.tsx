import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatInboxPage } from './chat-inbox/ChatInbox.tsx';
import './styles.css';
import './chat-inbox/chat-inbox.css';

// The authenticated Hub page provides this metadata. Every call still goes through the team ACL.
const root = document.getElementById('pawprint-chat-inbox');
if (root?.dataset.team && root.dataset.name) {
  createRoot(root).render(
    <StrictMode>
      <ChatInboxPage teamId={root.dataset.team} teamName={root.dataset.name} />
    </StrictMode>,
  );
}
