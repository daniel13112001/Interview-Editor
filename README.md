# Interview Practice

A minimal collaborative mock interview tool for two people. No test cases, no predefined data structures — just a question panel and a blank code editor, like the real thing.

## Setup

```bash
npm install
npm start
```

Open `http://localhost:3000` in your browser.

## How to use

1. Both you and your friend open the app
2. Enter the **same Session ID** to land in the same session
3. One person picks **Interviewer**, the other picks **Interviewee**
4. **Interviewer** pastes the problem in the left panel
5. **Interviewee** writes code in the right panel — both see changes live
6. Click **⇄ Switch Roles** at any time to swap

## Sharing with your friend (remote)

Since your friend is not on the same network, expose your server with ngrok:

```bash
# In a second terminal (while the server is running):
npx ngrok http 3000
```

ngrok will print an `https://` URL — share that with your friend. They open it in their browser and join your session.

> **Note:** The session ID and all content exist only in memory while the server runs. Starting the server fresh creates a clean slate.
