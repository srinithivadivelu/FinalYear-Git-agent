import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import {
  ListToolsRequestSchema,
  CallToolRequestSchema
} from "@modelcontextprotocol/sdk/types.js"

import axios from "axios"
import dotenv from "dotenv"

dotenv.config()

const server = new Server(
  {
    name: "github-report-mcp",
    version: "1.0.0"
  },
  {
    capabilities: {
      tools: {}
    }
  }
)

const TEAMS_WEBHOOK = process.env.TEAMS_WEBHOOK
const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const OWNER = process.env.REPO_OWNER
const REPO = process.env.REPO_NAME

async function getPRs() {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/pulls?state=all`

  const res = await axios.get(url, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`
    }
  })

  return res.data
}

async function sendToTeams(title, text) {
  const payload = {
    "@type": "MessageCard",
    "@context": "http://schema.org/extensions",
    summary: title,
    themeColor: "0076D7",
    title: title,
    text: text
  }

  await axios.post(TEAMS_WEBHOOK, payload)
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "daily_report",
        description: "Generate daily GitHub PR report"
      },
      {
        name: "weekly_report",
        description: "Generate weekly GitHub PR report"
      }
    ]
  }
})

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name } = request.params

  const prs = await getPRs()

  if (name === "daily_report") {
    const today = new Date().toISOString().slice(0, 10)

    const raised = prs
      .filter(pr => pr.created_at.startsWith(today))
      .map(pr => pr.title)

    const report = `Daily Report\n\nPR Raised:\n${raised.join("\n")}`

    await sendToTeams("Daily GitHub Report", report)

    return {
      content: [{ type: "text", text: report }]
    }
  }

  if (name === "weekly_report") {
    const merged = prs.filter(pr => pr.merged_at)

    const report = `Weekly Report\n\nMerged PRs: ${merged.length}`

    await sendToTeams("Weekly GitHub Report", report)

    return {
      content: [{ type: "text", text: report }]
    }
  }

  throw new Error("Unknown tool")
})

const transport = new StdioServerTransport()
await server.connect(transport)

async function test() {

  const prs = await getPRs()

  const report = `Test Report\nTotal PRs: ${prs.length}`

  await sendToTeams("Test GitHub Report", report)

}

test()