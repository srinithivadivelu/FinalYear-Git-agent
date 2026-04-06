import express from "express"
import axios from "axios"
import dotenv from "dotenv"
import fs from "fs"
import cron from "node-cron"
import nodemailer from "nodemailer"
import PDFDocument from "pdfkit"
import path from "path"
import OpenAI from "openai"

dotenv.config()

// OpenAI Configuration
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
})

const GITHUB_TOKEN = process.env.GITHUB_TOKEN
const OWNER = process.env.REPO_OWNER
const REPO = process.env.REPO_NAME
const TEAMS_WEBHOOKBOT = process.env.TEAMS_WEBHOOKBOT

console.log("DEBUG - GITHUB_TOKEN:", GITHUB_TOKEN ? GITHUB_TOKEN.substring(0, 10) + "..." : "NOT SET")
console.log("DEBUG - OWNER:", OWNER)
console.log("DEBUG - REPO:", REPO)

async function getPRs(retries = 3) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/pulls?state=all&per_page=100`
  console.log("DEBUG - Fetching PRs from:", url)

  for (let i = 0; i < retries; i++) {
    try {
      const res = await axios.get(url, {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "GitHub-Report-Bot"
        },
        timeout: 10000
      })
      console.log("DEBUG - PRs fetched successfully:", res.data.length)
      return res.data
    } catch (error) {
      console.error(`DEBUG - Error fetching PRs (attempt ${i + 1}/${retries}):`, error.message)
      if (error.response) {
        console.error("DEBUG - Status:", error.response.status, error.response.statusText)
        console.error("DEBUG - Details:", JSON.stringify(error.response.data, null, 2))
      }
      if (i < retries - 1) {
        console.log(`DEBUG - Retrying in 2 seconds...`)
        await new Promise(r => setTimeout(r, 2000))
      } else {
        throw error
      }
    }
  }
}

async function getIssues() {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/issues?state=all`
  console.log("DEBUG - Fetching Issues from:", url)

  try {
    const res = await axios.get(url, {
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}` }
    })
    console.log("DEBUG - Issues fetched successfully:", res.data.length)
    return res.data
  } catch (error) {
    console.error("DEBUG - Error fetching Issues:", error.response?.status, error.response?.statusText)
    console.error("DEBUG - Error details:", error.response?.data)
    throw error
  }
}

async function getContributors() {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/contributors`
  console.log("DEBUG - Fetching contributors from:", url)
  try {
    const res = await axios.get(url, {
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}` }
    })
    console.log("DEBUG - Contributors fetched:", res.data.length)
    return res.data
  } catch (error) {
    console.error("DEBUG - Error fetching contributors:", error.message)
    return []
  }
}

function getLastWeekDate() {
  const date = new Date()
  date.setDate(date.getDate() - 7)
  return date
}

// Fetch detailed PR info (includes changed_files, additions, deletions)
async function getPRDetails(prNumber, retries = 2) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/pulls/${prNumber}`

  for (let i = 0; i < retries; i++) {
    try {
      const res = await axios.get(url, {
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "GitHub-Report-Bot"
        },
        timeout: 10000
      })
      return res.data
    } catch (error) {
      console.error(`[PR Details] Error fetching PR #${prNumber} (attempt ${i + 1}/${retries}):`, error.message)
      if (i < retries - 1) {
        await new Promise(r => setTimeout(r, 1000))
      }
    }
  }
  return null
}

// Delay helper for rate limiting
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

// AI-Powered PR Summary Generator
async function generatePRSummary(pr) {
  try {
    // Check if OpenAI is configured
    if (!process.env.OPENAI_API_KEY) {
      console.log('[AI] No API key configured, skipping AI summary')
      return null
    }

    console.log(`[AI] Generating summary for PR #${pr.number}: ${pr.title}`)

    // Fetch detailed PR info to get changed_files, additions, deletions
    const prDetails = await getPRDetails(pr.number)
    const changedFiles = prDetails?.changed_files || 'Unknown'
    const additions = prDetails?.additions || 0
    const deletions = prDetails?.deletions || 0

    const prompt = `Analyze this GitHub Pull Request and provide a brief 1-2 sentence summary of what was implemented:

Title: ${pr.title}
Description: ${pr.body || 'No description provided'}
Files Changed: ${changedFiles} files
Additions: +${additions} lines
Deletions: -${deletions} lines

Provide a concise summary focusing on the main functionality or feature added.`

    const completion = await openai.chat.completions.create({
      model: "gpt-3.5-turbo",
      messages: [
        { role: "system", content: "You are a technical assistant that summarizes code changes briefly." },
        { role: "user", content: prompt }
      ],
      max_tokens: 100,
      temperature: 0.7
    })

    const summary = completion.choices[0].message.content.trim()
    console.log(`[AI] Generated summary: ${summary.substring(0, 50)}...`)

    // Add small delay to respect rate limits
    await delay(500)

    return summary
  } catch (error) {
    console.error('[AI] Error generating summary:', error.message)
    return null
  }
}

async function generateReportForUser(githubUsername, displayName) {
  const prs = await getPRs()
  const issues = await getIssues()
  const weekAgo = getLastWeekDate()

  // PRs created by this user in last 7 days
  const userPRs = prs.filter(pr =>
    pr.user.login === githubUsername &&
    new Date(pr.created_at) > weekAgo
  )

  // Merged PRs (with titles)
  const mergedPRs = userPRs.filter(pr => pr.merged_at)
  const raisedNotMerged = userPRs.filter(pr => !pr.merged_at)

  // Issues closed by this user in last 7 days
  const closedIssues = issues.filter(issue =>
    issue.assignee &&
    issue.assignee.login === githubUsername &&
    issue.state === "closed" &&
    issue.closed_at &&
    new Date(issue.closed_at) > weekAgo
  )

  // Build structured report object for better PDF generation
  const reportData = {
    name: displayName,
    summary: {
      merged: mergedPRs.length,
      raised: raisedNotMerged.length,
      issues: closedIssues.length
    },
    mergedPRs: [],
    pendingPRs: [],
    resolvedIssues: []
  }

  // Process Merged PRs (no AI summary for now)
  for (const pr of mergedPRs) {
    console.log(`[Report] Processing merged PR #${pr.number} for ${displayName}`)
    reportData.mergedPRs.push({
      number: pr.number,
      title: pr.title,
      summary: pr.body ? pr.body.split('\n')[0].substring(0, 100) : null,
      url: pr.html_url
    })
  }

  // Process Pending PRs (no AI summary for now)
  for (const pr of raisedNotMerged) {
    console.log(`[Report] Processing pending PR #${pr.number} for ${displayName}`)
    reportData.pendingPRs.push({
      number: pr.number,
      title: pr.title,
      summary: pr.body ? pr.body.split('\n')[0].substring(0, 100) : null,
      url: pr.html_url
    })
  }

  // Process Issues
  for (const issue of closedIssues) {
    reportData.resolvedIssues.push({
      number: issue.number,
      title: issue.title,
      summary: issue.body ? issue.body.split('\n')[0].substring(0, 100) : null
    })
  }

  // Generate text report for backward compatibility
  let report = `\n**${displayName}**\n`

  // Summary section at top
  const summaryParts = []
  if (mergedPRs.length > 0) {
    summaryParts.push(`Merged: ${mergedPRs.length} PR${mergedPRs.length > 1 ? 's' : ''}`)
  }
  if (raisedNotMerged.length > 0) {
    summaryParts.push(`Raised: ${raisedNotMerged.length} PR${raisedNotMerged.length > 1 ? 's' : ''}`)
  }
  if (closedIssues.length > 0) {
    summaryParts.push(`Issues Fixed: ${closedIssues.length}`)
  }

  if (summaryParts.length > 0) {
    report += `${summaryParts.join(' | ')}\n\n`
  }

  // MERGED PRs Section
  if (mergedPRs.length > 0) {
    report += `MERGED PULL REQUESTS:\n`
    for (const pr of reportData.mergedPRs) {
      report += `  PR #${pr.number}: ${pr.title}\n`
      if (pr.summary) {
        report += `  Summary: ${pr.summary}${pr.summary.length > 80 ? '...' : ''}\n`
      }
      report += `  Status: Successfully merged\n\n`
    }
  }

  // RAISED (NOT MERGED) PRs Section
  if (raisedNotMerged.length > 0) {
    report += `PENDING PULL REQUESTS:\n`
    for (const pr of reportData.pendingPRs) {
      report += `  PR #${pr.number}: ${pr.title}\n`
      if (pr.summary) {
        report += `  Summary: ${pr.summary}${pr.summary.length > 80 ? '...' : ''}\n`
      }
      report += `  Status: Awaiting review/merge\n\n`
    }
  }

  // ISSUES FIXED Section
  if (closedIssues.length > 0) {
    report += `ISSUES RESOLVED:\n`
    for (const issue of reportData.resolvedIssues) {
      report += `  Issue #${issue.number}: ${issue.title}\n`
      if (issue.summary) {
        report += `  Summary: ${issue.summary}${issue.summary.length > 80 ? '...' : ''}\n`
      }
      report += `  Status: Closed\n\n`
    }
  }

  // If no activity at all
  if (mergedPRs.length === 0 && userPRs.length === 0 && closedIssues.length === 0) {
    report += `No activity this week\n`
  }

  report += `\n`

  // Return both text and structured data
  return {
    text: report,
    data: reportData
  }
}

function loadUserMap() {
  if (!fs.existsSync("userMap.json")) return {}
  const data = fs.readFileSync("userMap.json", "utf8")
  if (!data || data.trim() === "") return {}
  try {
    return JSON.parse(data)
  } catch (e) {
    console.error("Error parsing userMap.json:", e.message)
    return {}
  }
}

function saveUserMap(map) {
  fs.writeFileSync("userMap.json", JSON.stringify(map, null, 2))
}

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
  console.log("Action:", req.body?.action)

  if (event === "pull_request") {
    const pr = req.body.pull_request
    const action = req.body.action

    // Handle review requested
    if (action === "review_requested") {
      const reviewer = req.body.requested_reviewer
      const filesChanged = pr.changed_files || "multiple"
      const additions = pr.additions || 0
      const deletions = pr.deletions || 0

      const message = `
👀 REVIEW REQUESTED

@${reviewer.login}

PR #${pr.number}: "${pr.title}"
Author: @${pr.user.login}
Files changed: ${filesChanged} files (+${additions}, -${deletions})

Review now: ${pr.html_url}
`
      console.log(`Sending review request to ${reviewer.login}...`)
      await sendToTeams("PR Review Requested", message)
    }
    // Handle regular PR events (opened, closed, merged)
    else if (["opened", "closed", "reopened"].includes(action)) {
      const message = `
PR Update

Title: ${pr.title}
Author: ${pr.user.login}
Action: ${action}
Link: ${pr.html_url}
`
      console.log("Sending PR update to Teams...")
      await sendToTeams("GitHub PR Activity", message)
    }
  }

  // Handle PR review submitted (approved, changes requested)
  if (event === "pull_request_review") {
    const review = req.body.review
    const pr = req.body.pull_request
    const reviewer = review.user
    const state = review.state // APPROVED, CHANGES_REQUESTED, COMMENTED

    let emoji = "📝"
    if (state === "approved") emoji = "✅"
    if (state === "changes_requested") emoji = "❌"

    const message = `
${emoji} PR REVIEW: ${state.replace("_", " ").toUpperCase()}

PR #${pr.number}: "${pr.title}"
Reviewer: @${reviewer.login}
Author: @${pr.user.login}

${review.body ? `Comment: "${review.body.substring(0, 100)}${review.body.length > 100 ? '...' : ''}"` : ""}

View review: ${review.html_url}
`
    console.log(`Sending review ${state} notification...`)
    await sendToTeams(`PR ${state.replace("_", " ")}`, message)
  }

  res.status(200).send("OK")
})

// Jira webhook endpoint
app.post("/jira", async (req, res) => {
  const event = req.headers["x-atlassian-webhook-identifier"]
  const body = req.body

  console.log("Jira Event:", event)
  console.log("Webhook Event:", body.webhookEvent)

  // Handle issue created/updated events
  if (body.issue) {
    const issue = body.issue
    const eventType = body.webhookEvent?.replace("jira:issue_", "") || "updated"

    const message = `
Jira Ticket ${eventType.toUpperCase()}

Key: ${issue.key}
Title: ${issue.fields.summary}
Status: ${issue.fields.status?.name || "Unknown"}
Priority: ${issue.fields.priority?.name || "None"}
Assignee: ${issue.fields.assignee?.displayName || "Unassigned"}
Reporter: ${issue.fields.reporter?.displayName || "Unknown"}
Type: ${issue.fields.issuetype?.name || "Task"}
Link: ${issue.self.replace("/rest/api/2/issue/", "/browse/")}
`
    console.log("Sending Jira message to Teams...")
    await sendToTeams(`Jira Ticket ${eventType.toUpperCase()}`, message)
  }

  res.status(200).send("OK")
})

app.post("/weekly", async (req, res) => {
  try {
    console.log("Received /weekly request:", req.body)

    let userMap = loadUserMap()
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    let report = `WEEKLY DEVELOPER REPORT\n${today}\n${'━'.repeat(40)}\n\n`

    // If user is provided, add/update them and generate their report
    if (req.body && req.body.from) {
      const sender = req.body.from
      const manager = req.body.mentions?.[0]?.name || "Manager"

      if (!userMap[sender]) {
        userMap[sender] = {
          github: sender.toLowerCase().replace(/\s/g, ""),
          manager: manager
        }
        saveUserMap(userMap)
        console.log(`Added new user: ${sender} -> ${userMap[sender].github}`)
      }

      const githubUser = userMap[sender].github
      const userReport = await generateReportForUser(githubUser, sender)
      report += userReport.text + "\n"
    }

    // Generate report for ALL contributors from GitHub
    const contributors = await getContributors()
    if (contributors.length === 0) {
      report += "No contributors found in this repository.\n"
    } else {
      for (const contributor of contributors) {
        const githubUsername = contributor.login
        // Skip if we already added this user above
        if (req.body && req.body.from && githubUsername === userMap[req.body.from]?.github) continue

        const userReport = await generateReportForUser(githubUsername, githubUsername)
        report += userReport.text + "\n"
      }
    }

    console.log("DEBUG - Sending to Teams webhook:", TEAMS_WEBHOOK ? TEAMS_WEBHOOK.substring(0, 50) + "..." : "NOT SET")
    console.log("DEBUG - Report length:", report.length)
    console.log("DEBUG - Report preview:", report.substring(0, 200))

    try {
      // Add footer to report
      report += `\n${'━'.repeat(40)}\nGenerated by GitHub Weekly Report Bot\n`

      await sendToTeams("📊 Weekly Developer Report", report)
      console.log("Weekly report sent to Teams!")
    } catch (teamsError) {
      console.error("DEBUG - Teams webhook error:", teamsError.response?.status, teamsError.response?.statusText)
      console.error("DEBUG - Teams response:", teamsError.response?.data)
      throw teamsError
    }
    res.send("Weekly report sent")
  } catch (error) {
    console.error("Error generating report:", error.message)
    console.error(error.stack)
    res.status(500).send("Error: " + error.message)
  }
})

// AUTOMATIC WEEKLY REPORT SCHEDULER
// Runs every Monday at 9:00 AM
cron.schedule('0 9 * * 1', async () => {
  console.log("[SCHEDULER] Running automatic weekly report...")
  console.log(`[SCHEDULER] Time: ${new Date().toLocaleString()}`)

  try {
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    let report = `WEEKLY DEVELOPER REPORT\n${today}\n${'━'.repeat(40)}\n\n`

    // Generate report for ALL contributors
    const contributors = await getContributors()
    if (contributors.length === 0) {
      report += "No contributors found in this repository.\n"
    } else {
      for (const contributor of contributors) {
        const githubUsername = contributor.login
        const userReport = await generateReportForUser(githubUsername, githubUsername)
        report += userReport.text + "\n"
      }
    }

    // Add footer
    report += `\n${'━'.repeat(40)}\nGenerated by GitHub Weekly Report Bot\n`

    await sendToTeams("Weekly Developer Report", report)
    console.log("[SCHEDULER] Weekly report sent successfully!")
  } catch (error) {
    console.error("[SCHEDULER] Error sending weekly report:", error.message)
  }
})

// STALE PR REMINDER FUNCTION
async function checkAndNotifyStalePRs() {
  const prs = await getPRs()
  const now = new Date()
  const staleThreshold = 1 * 24 * 60 * 60 * 1000 // 1 day in milliseconds

  // Find open PRs that haven't been updated in 3+ days
  const stalePRs = prs.filter(pr => {
    if (pr.state !== "open") return false
    const lastUpdated = new Date(pr.updated_at)
    const daysSinceUpdate = (now - lastUpdated)
    return daysSinceUpdate >= staleThreshold
  })

  if (stalePRs.length === 0) {
    console.log("[STALE PR] No stale PRs found!")
    return null
  }

  let message = `STALE PR ALERT\n\nThese PRs haven't been updated in 3+ days:\n\n`

  stalePRs.forEach(pr => {
    const lastUpdated = new Date(pr.updated_at)
    const daysOld = Math.floor((now - lastUpdated) / (24 * 60 * 60 * 1000))
    message += `PR #${pr.number} - "${pr.title}" by @${pr.user.login} (${daysOld} days old)\nLink: ${pr.html_url}\n\n`
  })

  message += `Please review or merge them!`

  await sendToTeams("Stale PR Alert", message)
  console.log(`[STALE PR] Found ${stalePRs.length} stale PRs, notification sent!`)
  return stalePRs.length
}

// STALE PR REMINDER SCHEDULER
// Runs every day at 10:00 AM
cron.schedule('0 10 * * *', async () => {
  console.log("[SCHEDULER] Checking for stale PRs...")
  try {
    await checkAndNotifyStalePRs()
  } catch (error) {
    console.error("[SCHEDULER] Error checking stale PRs:", error.message)
  }
})

console.log("[SCHEDULER] Stale PR check scheduled for every day at 10:00 AM")

// TEST ENDPOINT: Check stale PRs manually (POST or GET)
app.post("/stale-prs", async (_req, res) => {
  try {
    console.log("[TEST] Manual stale PR check requested")
    const count = await checkAndNotifyStalePRs()
    if (count === null) {
      res.send("No stale PRs found (all PRs are active)")
    } else {
      res.send(`Stale PR alert sent! Found ${count} stale PR(s).`)
    }
  } catch (error) {
    console.error("[TEST] Error:", error.message)
    res.status(500).send("Error: " + error.message)
  }
})

app.get("/stale-prs", async (_req, res) => {
  try {
    console.log("[TEST] Manual stale PR check requested via GET")
    const count = await checkAndNotifyStalePRs()
    if (count === null) {
      res.send("No stale PRs found (all PRs are active)")
    } else {
      res.send(`Stale PR alert sent! Found ${count} stale PR(s).`)
    }
  } catch (error) {
    console.error("[TEST] Error:", error.message)
    res.status(500).send("Error: " + error.message)
  }
})

console.log("[SCHEDULER] Weekly report scheduled for every Monday at 9:00 AM")

// GMAIL CONFIGURATION
const GMAIL_USER = process.env.GMAIL_USER
const GMAIL_PASS = process.env.GMAIL_PASS

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: GMAIL_USER,
    pass: GMAIL_PASS
  }
})

// GENERATE PROFESSIONAL PDF REPORT
async function generatePDFReport(filename, structuredReports = []) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' })
    const outputPath = `./reports/${filename}`

    // Ensure reports directory exists
    if (!fs.existsSync('./reports')) {
      fs.mkdirSync('./reports')
    }

    const stream = fs.createWriteStream(outputPath)
    doc.pipe(stream)

    // Colors
    const primaryColor = '#2563EB'
    const secondaryColor = '#1E40AF'
    const textColor = '#1F2937'
    const lightGray = '#DBEAFE'

    // Title Section
    doc.fontSize(28)
      .font('Helvetica-Bold')
      .fillColor(primaryColor)
      .text('Weekly Developer Report', 50, 50)

    // Date
    const today = new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })

    doc.fontSize(12)
      .font('Helvetica')
      .fillColor('#6B7280')
      .text(today, 50, 85)

    // Header line
    doc.moveTo(50, 110).lineTo(545, 110)
      .strokeColor(primaryColor)
      .lineWidth(2)
      .stroke()

    let yPosition = 130

    // Process each user's report
    for (const reportData of structuredReports) {
      // Check if we need a new page
      if (yPosition > 700) {
        doc.addPage()
        yPosition = 50
      }

      // Developer Name Header
      doc.fontSize(18)
        .font('Helvetica-Bold')
        .fillColor(secondaryColor)
        .text(reportData.name, 50, yPosition)

      yPosition += 30

      // Summary Stats Box
      const summaryParts = []
      if (reportData.summary.merged > 0) {
        summaryParts.push(`Merged: ${reportData.summary.merged} PR${reportData.summary.merged > 1 ? 's' : ''}`)
      }
      if (reportData.summary.raised > 0) {
        summaryParts.push(`Pending: ${reportData.summary.raised} PR${reportData.summary.raised > 1 ? 's' : ''}`)
      }
      if (reportData.summary.issues > 0) {
        summaryParts.push(`Issues: ${reportData.summary.issues}`)
      }

      if (summaryParts.length > 0) {
        doc.save()
        doc.rect(50, yPosition, 500, 35)
          .fill('#DBEAFE')
          .restore()

        doc.fontSize(11)
          .font('Helvetica-Bold')
          .fillColor(primaryColor)
          .text(summaryParts.join('  •  '), 60, yPosition + 12, { align: 'center' })

        yPosition += 50
      }

      // Merged PRs Section
      if (reportData.mergedPRs.length > 0) {
        doc.fontSize(13)
          .font('Helvetica-Bold')
          .fillColor('#059669')
          .text('Merged Pull Requests', 50, yPosition)

        yPosition += 25

        for (const pr of reportData.mergedPRs) {
          // Check page break
          if (yPosition > 720) {
            doc.addPage()
            yPosition = 50
          }

          // PR Title
          doc.fontSize(11)
            .font('Helvetica-Bold')
            .fillColor(textColor)
            .text(`#${pr.number}: ${pr.title}`, 60, yPosition)

          yPosition += 18

          // PR Summary
          if (pr.summary) {
            doc.fontSize(10)
              .font('Helvetica-Oblique')
              .fillColor('#4B5563')
              .text(pr.summary, 70, yPosition, { width: 460 })

            yPosition += 25
          } else {
            yPosition += 10
          }
        }

        yPosition += 15
      }

      // Pending PRs Section
      if (reportData.pendingPRs.length > 0) {
        // Check page break
        if (yPosition > 650) {
          doc.addPage()
          yPosition = 50
        }

        doc.fontSize(13)
          .font('Helvetica-Bold')
          .fillColor('#D97706')
          .text('Pending Pull Requests', 50, yPosition)

        yPosition += 25

        for (const pr of reportData.pendingPRs) {
          // Check page break
          if (yPosition > 720) {
            doc.addPage()
            yPosition = 50
          }

          // PR Title
          doc.fontSize(11)
            .font('Helvetica-Bold')
            .fillColor(textColor)
            .text(`#${pr.number}: ${pr.title}`, 60, yPosition)

          yPosition += 18

          // PR Summary
          if (pr.summary) {
            doc.fontSize(10)
              .font('Helvetica-Oblique')
              .fillColor('#4B5563')
              .text(pr.summary, 70, yPosition, { width: 460 })

            yPosition += 25
          } else {
            yPosition += 10
          }
        }

        yPosition += 15
      }

      // Resolved Issues Section
      if (reportData.resolvedIssues.length > 0) {
        // Check page break
        if (yPosition > 650) {
          doc.addPage()
          yPosition = 50
        }

        doc.fontSize(13)
          .font('Helvetica-Bold')
          .fillColor('#7C3AED')
          .text('Resolved Issues', 50, yPosition)

        yPosition += 25

        for (const issue of reportData.resolvedIssues) {
          // Check page break
          if (yPosition > 720) {
            doc.addPage()
            yPosition = 50
          }

          // Issue Title
          doc.fontSize(11)
            .font('Helvetica-Bold')
            .fillColor(textColor)
            .text(`#${issue.number}: ${issue.title}`, 60, yPosition)

          yPosition += 20

          // Issue Summary
          if (issue.summary) {
            doc.fontSize(10)
              .font('Helvetica-Oblique')
              .fillColor('#4B5563')
              .text(issue.summary, 70, yPosition, { width: 460 })

            yPosition += 20
          }
        }

        yPosition += 15
      }

      // No activity message
      if (reportData.mergedPRs.length === 0 &&
          reportData.pendingPRs.length === 0 &&
          reportData.resolvedIssues.length === 0) {
        doc.fontSize(11)
          .font('Helvetica-Oblique')
          .fillColor('#9CA3AF')
          .text('No activity recorded this week', 60, yPosition)

        yPosition += 30
      }

      // Section separator line
      yPosition += 10
      doc.moveTo(50, yPosition).lineTo(545, yPosition)
        .strokeColor('#E5E7EB')
        .lineWidth(1)
        .stroke()

      yPosition += 30
    }

    // Footer
    const pageCount = doc.bufferedPageRange().count
    for (let i = 0; i < pageCount; i++) {
      doc.switchToPage(i)

      // Footer line
      doc.moveTo(50, 780).lineTo(545, 780)
        .strokeColor('#E5E7EB')
        .lineWidth(1)
        .stroke()

      // Footer text
      doc.fontSize(9)
        .font('Helvetica')
        .fillColor('#9CA3AF')
        .text('Generated by GitHub Weekly Report Bot', 50, 790)

      // Page number
      doc.text(`Page ${i + 1} of ${pageCount}`, 0, 790, { align: 'right', width: 545 })
    }

    doc.end()

    stream.on('finish', () => resolve(outputPath))
    stream.on('error', reject)
  })
}

// SEND EMAIL WITH PDF
async function sendEmailWithPDF(to, subject, text, pdfPath) {
  const mailOptions = {
    from: GMAIL_USER,
    to: to,
    subject: subject,
    text: text,
    attachments: [
      {
        filename: path.basename(pdfPath),
        path: pdfPath
      }
    ]
  }

  await transporter.sendMail(mailOptions)
  console.log(`[EMAIL] Report sent to ${to}`)
}

// WEB DASHBOARD - HTML PAGE
app.get('/dashboard', async (_req, res) => {
  // Fetch contributors dynamically
  let contributors = []
  try {
    contributors = await getContributors()
  } catch (err) {
    console.error('[DASHBOARD] Error fetching contributors:', err.message)
  }

  const contributorOptions = contributors.map(c =>
    `<option value="${c.login}">${c.login}</option>`
  ).join('')

  res.send(`
<!DOCTYPE html>
<html>
<head>
  <title>GitHub Bot Dashboard</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; background: #f5f5f5; }
    h1 { color: #333; text-align: center; }
    .card { background: white; padding: 30px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
    label { display: block; margin-top: 15px; font-weight: bold; }
    input, select { width: 100%; padding: 10px; margin-top: 5px; border: 1px solid #ddd; border-radius: 5px; box-sizing: border-box; }
    button { width: 100%; padding: 15px; margin-top: 20px; background: #0078d4; color: white; border: none; border-radius: 5px; cursor: pointer; font-size: 16px; }
    button:hover { background: #005a9e; }
    #result { margin-top: 20px; padding: 15px; border-radius: 5px; display: none; }
    .success { background: #d4edda; color: #155724; }
    .error { background: #f8d7da; color: #721c24; }
    .loading { text-align: center; color: #666; }
    .help { font-size: 12px; color: #666; margin-top: 5px; }
  </style>
</head>
<body>
  <h1>📊 Weekly Report Dashboard</h1>
  <div class="card">
    <h3>Send Weekly Report via Email</h3>

    <label>Select Recipient Type:</label>
    <select id="recipientType" onchange="toggleSections()">
      <option value="individual">Specific Contributor</option>
      <option value="everyone">All Contributors</option>
    </select>

    <div id="userSection">
      <label>Select GitHub User:</label>
      <select id="githubUser">
        ${contributorOptions}
      </select>
    </div>

    <div id="emailSection">
      <label>Email Address(es):</label>
      <input type="text" id="email" placeholder="swetha@email.com, srinithi@email.com">
      <div class="help">For multiple emails, separate with commas</div>
    </div>

    <button onclick="sendReport()">Generate & Send Report</button>

    <div id="result"></div>
  </div>

  <script>
    function toggleSections() {
      const type = document.getElementById('recipientType').value;
      const userSection = document.getElementById('userSection');
      userSection.style.display = type === 'individual' ? 'block' : 'none';
    }

    async function sendReport() {
      const type = document.getElementById('recipientType').value;
      const email = document.getElementById('email').value.trim();
      const githubUser = document.getElementById('githubUser').value;
      const result = document.getElementById('result');

      if (!email) {
        result.className = 'error';
        result.textContent = 'Please enter at least one email address';
        result.style.display = 'block';
        return;
      }

      // Validate email format (more permissive)
      const emails = email.split(',').map(e => e.trim()).filter(e => e);
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const invalidEmails = emails.filter(e => {
        // Basic check: must contain @ and a dot after @
        const atIndex = e.indexOf('@');
        if (atIndex === -1) return true;
        const domain = e.substring(atIndex + 1);
        return !domain.includes('.') || domain.endsWith('.');
      });

      if (invalidEmails.length > 0) {
        result.className = 'error';
        result.textContent = 'Invalid email(s): ' + invalidEmails.join(', ');
        result.style.display = 'block';
        return;
      }

      result.className = 'loading';
      result.textContent = 'Generating report and sending email(s)...';
      result.style.display = 'block';

      try {
        const response = await fetch('/send-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type, email, githubUser })
        });

        const data = await response.text();

        if (response.ok) {
          result.className = 'success';
          result.textContent = '✅ ' + data;
        } else {
          result.className = 'error';
          result.textContent = '❌ ' + data;
        }
      } catch (error) {
        result.className = 'error';
        result.textContent = '❌ Error: ' + error.message;
      }
    }
  </script>
</body>
</html>
  `)
})

// API ENDPOINT: Generate and Send Report
app.post('/send-report', async (req, res) => {
  try {
    const { type, email, githubUser } = req.body

    if (!GMAIL_USER || !GMAIL_PASS) {
      return res.status(500).send('Gmail credentials not configured. Add GMAIL_USER and GMAIL_PASS to .env file.')
    }

    console.log(`[DASHBOARD] Generating report for: ${type}, user: ${githubUser || 'all'}`)

    // Parse multiple emails
    const emailList = email.split(',').map(e => e.trim()).filter(e => e)

    const contributors = await getContributors()
    const structuredReports = []

    if (type === 'individual') {
      // Find specific user selected from dropdown
      const selectedUser = githubUser || contributors[0]?.login
      if (selectedUser) {
        const userReport = await generateReportForUser(selectedUser, selectedUser)
        if (userReport.data) {
          structuredReports.push(userReport.data)
        }
      } else {
        return res.status(400).send('No contributors found in repository')
      }
    } else {
      // Generate for everyone
      for (const contributor of contributors) {
        const userReport = await generateReportForUser(contributor.login, contributor.login)
        if (userReport.data) {
          structuredReports.push(userReport.data)
        }
      }
    }

    // Generate PDF with structured data
    const filename = `weekly-report-${Date.now()}.pdf`
    const pdfPath = await generatePDFReport(filename, structuredReports)

    // Send email(s)
    const subject = type === 'individual'
      ? `Weekly Developer Report - ${githubUser || 'Individual'}`
      : 'Weekly Developer Report - All Contributors'

    const message = type === 'individual'
      ? `Please find the weekly developer report attached.`
      : `Please find the weekly report for all contributors attached.`

    // Send to all provided emails
    const sendPromises = emailList.map(e =>
      sendEmailWithPDF(e, subject, message, pdfPath)
    )

    await Promise.all(sendPromises)

    res.send(`Report sent successfully to ${emailList.length} email(s): ${emailList.join(', ')}`)

    // Cleanup PDF file after sending
    setTimeout(() => {
      fs.unlink(pdfPath, (err) => {
        if (err) console.error('Error deleting PDF:', err)
      })
    }, 60000) // Delete after 1 minute

  } catch (error) {
    console.error('[DASHBOARD] Error:', error.message)
    res.status(500).send('Error generating report: ' + error.message)
  }
})

console.log("[DASHBOARD] Web dashboard available at http://localhost:3000/dashboard")

app.listen(3000, () => {
  console.log("Webhook server running on port 3000")
})
