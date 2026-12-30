# Vercel Usage

Shows the Vercel AI Gateway limits in Paseo Usage and in `paseo usage`: the Token Pass monthly allowance and 5-hour window, what is left of the pass, and the team credit balance.

![Vercel AI Gateway card in Paseo Usage, with the app set to Portuguese](assets/usage.png)

## How it works

The plugin calls `GET https://ai-gateway.vercel.sh/v1/credits`. It runs no model, so it uses no tokens.

## Setup

The key comes from Pi's login (`auth.json` in the Pi agent directory), or from `AI_GATEWAY_API_KEY` in the daemon environment. There are no settings. `$VAR` and `!command` values in `auth.json` are not evaluated.

Requires Paseo 0.22.4 or newer.

## Data and limits

The key stays on the daemon machine and goes only to `ai-gateway.vercel.sh`. Agents show the report only when they run a `vercel-ai-gateway/` model on the `pi` provider.

## Install

```sh
paseo plugin add git:rafaelkillua/paseo-plugins:plugins/vercel-usage
```
