const axios = require("axios")

const url = "https://defaulta94ff1ade704467aa59831836c8cf5.44.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/3672fe3d3168426f8ef8772bfc2d67f5/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=jJZ8DiZxrTHzY_P5Y3fxPQEWp-LVaXyQUeVX13BjoWk"

const payload = {
  "@type": "MessageCard",
  "@context": "http://schema.org/extensions",
  summary: "GitHub Alert",
  themeColor: "0076D7",
  title: "GitHub Bot Connected 🚀",
  text: "Webhook integration working successfully."
}

axios.post(url, payload)
.then(() => console.log("Message sent"))
.catch(err => console.log(err))