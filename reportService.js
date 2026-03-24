function dailyReport(prs){

const today=new Date().toISOString().slice(0,10)

let raised=[]
let merged=[]
let ongoing=[]

prs.forEach(pr=>{

const created=pr.created_at.slice(0,10)

if(created===today) raised.push(pr.title)

if(pr.merged_at) merged.push(pr.title)

if(pr.state==="open") ongoing.push(pr.title)

})

return `
PR Raised
${raised.join("\n")}

PR Merged
${merged.join("\n")}

Ongoing Tasks
${ongoing.join("\n")}
`
}

module.exports={dailyReport}