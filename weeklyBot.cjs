const express = require("express")
const axios = require("axios")
const fs = require("fs")
require("dotenv").config()

const {generateWeeklyReport} = require("./reportGenerator.cjs")

const app = express()
app.use(express.json())

function loadUserMap(){

 if(!fs.existsSync("userMap.json"))
  return {}

 return JSON.parse(fs.readFileSync("userMap.json"))
}

function saveUserMap(map){

 fs.writeFileSync(
  "userMap.json",
  JSON.stringify(map,null,2)
 )
}

app.post("/weekly", async(req,res)=>{

 const sender = req.body.from
 const manager = req.body.mentions[0].name

 let userMap = loadUserMap()

 if(!userMap[sender]){

  userMap[sender] = {
   github: sender.toLowerCase(),
   manager: manager
  }

  saveUserMap(userMap)
 }

 const githubUser = userMap[sender].github

 const report = await generateWeeklyReport(githubUser)

 const message = `
Weekly Developer Report

Developer: ${sender}
Manager: ${manager}

${report}
`

 await axios.post(process.env.TEAMS_WEBHOOKBOT,{
  text: message
 })

 res.send("Weekly report sent")
})

app.listen(4000,()=>{
 console.log("Weekly bot running on port 4000")
})