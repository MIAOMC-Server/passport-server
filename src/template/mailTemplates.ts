class mailTemplates {
    static verificationEmail = ({
        action,
        OTP,
        expireMinute
    }: {
        action: string
        OTP: string
        expireMinute: number
    }) => {
        const content = `<h1 style="font-size: 24px; font-weight: 400; margin: 0 0 16px 0">验证您的请求</h1><p style="margin: 0 0 16px 0">您好：<br/><br/>您当前正在执行 <span style="color: #e8771a; font-weight: bold">${action}</span> 操作，若非您本人发起，请忽略此邮件。</p><p style="margin: 0 0 24px 0">若要继续完成验证，请在页面中输入以下验证码：</p><div style="font-size: 32px;font-weight: bold;letter-spacing: 8px;margin: 32px 0;color: #e8771a;">${OTP}</div><p style="margin: 16px 0 0; color: #5f6368; font-size: 14px">此验证码将在 ${expireMinute} 分钟后失效，请勿分享给他人。</p>`
        return this.mailTemplate(content)
    }

    static forgotPassword = ({
        username,
        resetLink,
        expireMinute
    }: {
        username: string
        resetLink: string
        expireMinute: number
    }) => {
        const content = `<h1 style="font-size: 24px; font-weight: 400; margin: 0 0 16px 0">重置您的密码</h1><p style="margin: 0 0 24px 0">您好 ${username}，<br/><br/>我们收到了来自您的密码重置请求。<br/>点击下面的按钮以重置您的MIAOMC账户密码。若非您本人发起，请忽略此邮件。</p><center><a href="${resetLink}" class="button">重置密码</a></center><p style="margin: 24px 0 0 0">如果按钮无法点击，可复制并访问以下链接：</p><a href="${resetLink}">${resetLink}</a><br/><p style="margin: 16px 0 0; color: #5f6368; font-size: 14px">此链接将在 ${expireMinute} 分钟后失效，请勿分享给他人。</p>`
        return this.mailTemplate(content)
    }

    static welcomeEmail = ({ username }: { username: string }) => {
        const content = `<h1 style="font-size: 24px; font-weight: 400; margin: 0 0 16px 0">欢迎加入MIAOMC！</h1><p style="margin: 0 0 24px 0">您好 ${username}，<br/><br/>感谢您注册MIAOMC账户！我们很高兴您成为我们社区的一员。<br/>如果您有任何问题或需要帮助，请随时联系我们的支持团队。</p><p style="margin: 16px 0 0; color: #5f6368; font-size: 14px">祝您天天开心！</p>`
        return this.mailTemplate(content)
    }

    static notificationEmail = ({ title, message }: { title: string; message: string }) => {
        const content = `<h1 style="font-size: 24px; font-weight: 400; margin: 0 0 16px 0">${title}</h1><p style="margin: 0 0 24px 0">${message}</p><p style="margin: 16px 0 0; color: #5f6368; font-size: 14px">这是一封来自MIAOMC的邮件通知。</p>`
        return this.mailTemplate(content)
    }
    static userSuspendedEmail = ({ username, reason }: { username: string; reason: string }) => {
        const content = `<h1 style="font-size: 24px; font-weight: 400; margin: 0 0 16px 0; color:#d93025;">账户已被暂停</h1><p style="margin: 0 0 24px 0">您好 ${username}，<br/><br/>您的MIAOMC账户已被暂停，原因如下：<br/>${reason}</p><p style="margin: 16px 0 0; color: #5f6368; font-size: 14px">如有疑问，请联系支持团队。</p>`
        return this.mailTemplate(content)
    }

    static mailTemplate = (content: string) => {
        return `<!doctype html><html lang="zh"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><style>body{margin:0;padding:0;background:#f7f7f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#3c4043}table{border-collapse:collapse}.container{max-width:600px;min-width:400px;margin:32px auto;background:#ffffff;border:1px solid #dadce0;border-radius:8px;overflow:hidden}.top-bar{height:4px;background:#e8771a}.header{padding:40px 48px 24px;text-align:center}.content{padding:0 48px 32px;line-height:1.6;font-size:16px}.button{display:inline-block;padding:10px 24px;background:#e8771a;color:#ffffff!important;text-decoration:none;border-radius:4px;font-size:14px;font-weight:500;margin:24px 0}.button-warning{background:#ea4034}.divider{border-top:1px solid #dadce0;margin:32px 0}.footer{padding:24px 48px;text-align:center;font-size:12px;color:#5f6368;line-height:1.5}a{color:#e8771a;text-decoration:none}a:hover{text-decoration:underline}@media(max-width:600px){.container{margin:16px;border-radius:0}.header,.content,.footer{padding-left:24px!important;padding-right:24px!important}.header{padding-top:32px!important}}</style></head><body><table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table class="container"><tr><td class="top-bar"></td></tr><tr><td class="header"><img src="https://i1.mcobj.com/imgb/u1/20251211_693a6b7ed266b.png" alt="MIAOMC" width="280" style="max-width: 100%; height: auto" /></td></tr><tr><td class="content">${content}</td></tr><tr><td class="divider"></td></tr><tr><td class="footer">©2025 MIAOMC.CN All rights reserved.<br/>如需帮助，请联系<a href="mailto:support@miaomc.cn">support@miaomc.cn</a><!--<br/><a href="[隐私政策链接]">隐私政策</a>·<a href="[条款链接]">服务条款</a>--></td></tr></table></td></tr></table></body></html>`
    }
}

const emailTemplates = mailTemplates
export default emailTemplates
