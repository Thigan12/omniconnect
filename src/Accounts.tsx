import {useState} from 'react';
import {useApp} from './state';
import {platforms,labels,type Platform} from './types';

export function Accounts(){
  const a=useApp(),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const [showSandbox,setShowSandbox]=useState(false);
  const [phoneId,setPhoneId]=useState('');
  const [wabaId,setWabaId]=useState('');
  const [token,setToken]=useState('');

  async function connect(platform:Platform){
    if(a.demo){a.setToast('Exit the demo and sign in to connect a real channel.');return;}
    setBusy(platform);setError('');
    try{
      const result=await a.action('startOAuth',{platform});
      location.assign(result.url);
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy('');
    }
  }

  async function handleConnectSandbox(e:React.FormEvent){
    e.preventDefault();
    if(a.demo){a.setToast('Exit the demo to connect sandbox numbers.');return;}
    if(!phoneId.trim()||!token.trim()){setError('Phone Number ID and Access Token are required.');return;}
    setBusy('sandbox');setError('');
    try{
      await a.action('connectSandboxWhatsApp',{phoneNumberId:phoneId.trim(),wabaId:wabaId.trim()||undefined,accessToken:token.trim()});
      a.setToast('Meta Sandbox WhatsApp channel connected successfully.');
      setShowSandbox(false);
      setPhoneId('');setWabaId('');setToken('');
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy('');
    }
  }

  return <main className="page">
    <div className="page-heading">
      <div>
        <h1>Connected accounts</h1>
        <p>Connect your business channels via direct Meta OAuth 2.0 and WhatsApp Business Cloud API.</p>
      </div>
      <button className="text-button" onClick={()=>setShowSandbox(!showSandbox)}>
        {showSandbox?'Hide Sandbox Fallback':'Meta Sandbox Fallback'}
      </button>
    </div>

    {new URLSearchParams(location.hash.split('?')[1]||'').get('connected')&&<p className="notice">Authorization returned. Check your connected accounts below.</p>}
    {error&&<p className="error notice" role="alert">{error}</p>}

    {showSandbox&&<section className="card account-card" style={{border:'1px dashed var(--accent)',background:'#fcfcfd'}}>
      <div className="inline" style={{justifyContent:'space-between'}}>
        <div>
          <h2>Meta Sandbox Test Number (Verification Fallback)</h2>
          <p style={{fontSize:'13px',color:'var(--muted)'}}>
            Because full Embedded Signup requires Meta Business Verification, use your Meta Developer Sandbox test number to test live messaging end-to-end. Tokens are securely validated server-side by Edge Functions and never exposed client-side.
          </p>
        </div>
      </div>
      <form onSubmit={handleConnectSandbox} style={{display:'flex',flexDirection:'column',gap:'12px',marginTop:'10px'}}>
        <label style={{marginBottom:0}}>
          Phone Number ID
          <input required placeholder="e.g. 104829384729182" value={phoneId} onChange={e=>setPhoneId(e.target.value)}/>
        </label>
        <label style={{marginBottom:0}}>
          WhatsApp Business Account ID (WABA ID - Optional)
          <input placeholder="e.g. 10983746251423" value={wabaId} onChange={e=>setWabaId(e.target.value)}/>
        </label>
        <label style={{marginBottom:0}}>
          System / Developer Access Token (Server-side storage only)
          <input type="password" required placeholder="EAA..." value={token} onChange={e=>setToken(e.target.value)}/>
        </label>
        <div className="inline" style={{marginTop:'8px'}}>
          <button className="primary" type="submit" disabled={busy==='sandbox'||a.role!=='admin'}>
            {busy==='sandbox'?'Verifying with Graph API…':'Connect Meta Sandbox Number'}
          </button>
          <button type="button" onClick={()=>setShowSandbox(false)}>Cancel</button>
        </div>
      </form>
    </section>}

    <div className="account-grid">
      {platforms.map(platform=><section className="card account-card" key={platform}>
        <h2>{labels[platform]}</h2>
        <p>
          {platform==='youtube'?'Channel comments and direct video replies.':
           platform==='tiktok'?'Business Messaging requires approved TikTok commercial developer account.':
           platform==='whatsapp'?'Meta WhatsApp Embedded Signup (Cloud API) with direct phone validation.':
           platform==='facebook'?'Facebook Pages & Messenger via Meta OAuth with page management scopes.':
           'Instagram Professional direct messages and media comments via Meta Graph API.'}
        </p>

        {a.accounts.filter(account=>account.platform===platform).map(account=><div className="connected-account" key={account.id}>
          <strong>{account.name}</strong>
          <span className="pill">{account.status}</span>
          {account.error&&<p className="error">{account.error}</p>}
          <button disabled={a.demo||!!busy||a.role!=='admin'} onClick={async()=>{
            if(!confirm('Disconnect '+account.name+'? Existing conversations will remain.'))return;
            setBusy(account.id);
            try{await a.action('disconnectAccount',{accountId:account.id});}catch{}finally{setBusy('');}
          }}>Disconnect</button>
        </div>)}

        <button className="primary" disabled={!!busy||a.role!=='admin'} onClick={()=>connect(platform)}>
          {busy===platform?'Opening Meta authorization…':
           platform==='whatsapp'?'Connect WhatsApp via Meta':
           platform==='instagram'?'Connect with Instagram':
           platform==='facebook'?'Connect with Facebook':
           'Connect '+labels[platform]}
        </button>
      </section>)}
    </div>

    <p className="data-footnote">
      Inbound messages from Meta (Facebook, Instagram, WhatsApp) arrive via signed HMAC webhooks in real-time. Direct one-click login uses official Meta OAuth dialogs and Edge Function token exchange.
    </p>
  </main>;
}
