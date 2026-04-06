const axios = require("axios")
require("dotenv").config()

const token = process.env.GITHUB_TOKEN
const owner = process.env.REPO_OWNER
const repo = process.env.REPO_NAME

async function getPRs(){

    const url=`https://api.github.com/repos/${owner}/${repo}/pulls?state=all`

    const res=await axios.get(url,{
        headers:{Authorization:`Bearer ${token}`}
    })

    return res.data
}
async function getIssues(){

 const url=`https://api.github.com/repos/${owner}/${repo}/issues?state=all`

 const res=await axios.get(url,{
        headers:{Authorization:`Bearer ${token}`}
    })

 return res.data
}
module.exports={getPRs,getIssues}