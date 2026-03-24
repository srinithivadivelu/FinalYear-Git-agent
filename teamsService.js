const axios=require("axios")
require("dotenv").config()

const webhook=process.env.TEAMS_WEBHOOK

async function sendToTeams(message){

    await axios.post(webhook,{
        text:message
    })
}

module.exports={sendToTeams}