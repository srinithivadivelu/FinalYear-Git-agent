const express=require("express")
const {sendToTeams}=require("./teamsService")

const app=express()
app.use(express.json())

app.post("/github-webhook", async(req,res)=>{

    const data=req.body

    if(data.pull_request){

        const pr=data.pull_request

        const msg=`
PR Update

Title: ${pr.title}
Author: ${pr.user.login}

${pr.html_url}
`

        await sendToTeams(msg)
    }

    res.send("ok")
})

app.listen(5000,()=>{
console.log("Server running")
})