const {getPRs,getIssues} = require("./githubservice-bot.cjs")

function getLastWeekDate(){

 const date = new Date()
 date.setDate(date.getDate()-7)
 return date
}

async function generateWeeklyReport(user){

 const prs = await getPRs()
 const issues = await getIssues()

 const weekAgo = getLastWeekDate()

 const userPRs = prs.filter(pr =>
  pr.user.login === user &&
  new Date(pr.created_at) > weekAgo
 )

 const mergedPRs = userPRs.filter(pr => pr.merged_at)

 const openIssues = issues.filter(issue =>
  issue.assignee &&
  issue.assignee.login === user &&
  issue.state === "open"
 )

 const closedIssues = issues.filter(issue =>
  issue.assignee &&
  issue.assignee.login === user &&
  issue.state === "closed"
 )

 let report = ""

 report += `PRs Created: ${userPRs.length}\n`
 report += `PRs Merged: ${mergedPRs.length}\n\n`

 report += `Completed Issues:\n`
 closedIssues.forEach(i=>{
  report+=`• ${i.title}\n`
 })

 report += `\nOngoing Issues:\n`
 openIssues.forEach(i=>{
  report+=`• ${i.title}\n`
 })

 return report
}

module.exports={generateWeeklyReport}