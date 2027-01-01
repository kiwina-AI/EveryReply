# EveryReply

EveryReply is an AI chat assistant for websites. A visitor asks a question in plain language, and the assistant answers it from the pages of the website concerned.

<img src="docs/docs-widget.png" alt="The chat window on a website, answering a visitor's question." width="266">

*The chat window on a website, answering a visitor's question.*

EveryReply is free and self-hosted. It runs on your own computer or server and is connected to an AI provider of your choosing.

## Features

- **Answers drawn from your website.** For each question, the assistant selects the pages most likely to contain the answer, reads them at that moment and replies.
- **Answers of your own, where they matter most.** You may write the answer to any question yourself. Such an answer is given word for word, costs nothing to serve and remains available even when your AI provider is not. The console can also draft an initial set of answers from your website.
- **A record of what visitors ask.** Conversations are kept for you to read, and questions that the assistant could not answer are listed, so that an answer may be added.
- **A chat window that suits your website.** You choose its name, greeting, color and position, and the hours during which the assistant answers.

## Requirements

- A server with [Docker](https://docs.docker.com/get-docker/) installed.
- An account with an AI provider, and its API key. OpenAI, Anthropic, DeepSeek and Cloudflare are supported, as is any service compatible with the OpenAI API.

Your AI provider charges you for each question that the assistant answers; answers you have written yourself incur no charge.

## Installation

1. Download EveryReply and copy the settings template:

   ```sh
   git clone https://github.com/kiwina-AI/EveryReply.git
   cd EveryReply
   cp .env.example .env
   ```

2. Edit the `.env` file as shown below, with the values of your AI provider:

   ```sh
   DB_PASSWORD=choose-a-long-password
   LLM_PROVIDER=openai
   LLM_MODEL=model-identifier
   LLM_API_KEY=key-not-a-real-credential
   ```

   `LLM_PROVIDER`, `LLM_MODEL` and `LLM_API_KEY` may instead be set after the installation, on the **AI provider** screen of the console.

3. Start EveryReply:

   ```sh
   docker compose up -d --wait
   ```

4. Display the one-time setup link:

   ```sh
   docker compose logs app
   ```

5. Open the link in your browser, and choose the email address and password with which you will sign in.

The setup link may be used once and expires after one hour. Should it expire before use, restart EveryReply with `docker compose restart app`, and a new link will be printed.

Once setup is complete, the console is available at `http://localhost:8080`.

Changes to the AI provider settings in the `.env` file take effect when EveryReply restarts. Select **Restart** on the **System** screen, or run `docker compose restart app`. After any change made in the console that requires a restart, the console prompts you to restart. A change to `DB_PASSWORD` requires `docker compose up -d --wait`.

To run a ready-made image rather than building EveryReply yourself, use `docker-compose.prebuilt.yml`: add `-f docker-compose.prebuilt.yml` after `docker compose` in steps 3 and 4.

The file [`.env.example`](.env.example) describes the settings that the Compose files pass to EveryReply.

### Running without Docker

EveryReply also runs on Node.js 22.9 or later. After step 2, run these commands in place of steps 3 and 4:

```sh
npm ci
npm start
```

The setup link appears in the output. Data is stored in the `data` folder, or in a Postgres database when `DATABASE_URL` contains its address.

## First steps

1. **Add your website.** Enter its address and select **Read website**. EveryReply then reads the list of pages on your website.
2. **Set your AI provider**, if you did not do so during the installation. On the **AI provider** screen, enter the provider, the model ID and the API key, select **Save changes**, and then select **Restart**.
3. **Try the assistant.** Select **Try the assistant** at the top of the console, and ask the questions your customers ask most often. These test conversations are not recorded.
4. **Add your own answers.** On the **Curated answers** screen, select **AI Generate** to obtain an initial set of answers drafted from your website, then correct them or write your own.
5. **Place the chat window on your website.** The **Widget installation** screen displays a short piece of code. Paste it into your website, immediately before the closing body tag. Most website builders, including WordPress, Wix, Shopify and Squarespace, provide a place for code of this kind.

## Hosting EveryReply

You can also host EveryReply for free, without a server of your own. The guide [How to set up a serverless and free EveryReply](https://kiwina.ai/blog/how-to-set-up-a-serverless-and-free-everyreply) explains each step.

## Points to note

- **The assistant answers only from your website, your uploaded documents and your own answers.** Where it cannot find an answer, it says so rather than guessing.
- **Questions spanning many pages are its principal limitation.** It reads only a few pages for each question; a request such as "list everything you sell" may therefore receive an incomplete answer. An answer of your own is the remedy for questions of this kind.
- **A large website requires one decision.** By default, the assistant considers the first 400 pages of a website. For a larger website, the limit may be raised on the **Website pages** screen, at a higher cost per question, or pages that visitors do not ask about may be excluded.
- **The assistant may be switched off at any time**, using the switch at the top of the console. Visitors then see no chat window, and no cost is incurred.
- **Your data remains on your server.** Conversations, answers and settings are stored by your installation. Questions are sent to your AI provider solely in order to be answered.

## API

Other programs may use the HTTP API of EveryReply with a key created on the **API keys** screen. This request returns the connected website:

```sh
API_KEY='key-not-a-real-credential'
curl -H "Authorization: Bearer $API_KEY" http://localhost:8080/api/tenants
```

## Support

To report a problem or ask a question, open an issue on GitHub. Every issue is read.

## About

EveryReply is developed by [kiwina.ai](https://kiwina.ai)

## License

EveryReply is released under the Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
