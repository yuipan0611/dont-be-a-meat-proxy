import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PasteDemo } from './paste-demo/PasteDemo.tsx';
import './paste-demo/paste-demo.css';

// 首頁（/、/welcome）的貼對話示範。沒有 JS 時，頁面上的 <noscript> 說明會留著。
const root = document.getElementById('paste-demo');
if (root) createRoot(root).render(<StrictMode><PasteDemo /></StrictMode>);
