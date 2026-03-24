import express from "express"
import axios from "axios"
import dotenv from "dotenv"

dotenv.config()

const app = express()
app.use(express.json())

const TEAMS_WEBHOOK = process.env.TEAMS_WEBHOOK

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

app.post("/", async (req, res) => {

  const event = req.headers["x-github-event"]

  console.log("GitHub Event:", event)
  console.log("Action:", req.body.action)

  if (event === "pull_request") {

    const pr = req.body.pull_request

    const message = `
PR Update

Title: ${pr.title}
Author: ${pr.user.login}
Action: ${req.body.action}
Link: ${pr.html_url}
`

    console.log("Sending message to Teams...")

    await sendToTeams("GitHub PR Activity", message)
  }

  res.status(200).send("OK")
})

app.listen(3000, () => {
  console.log("Webhook server running on port 3000")
})