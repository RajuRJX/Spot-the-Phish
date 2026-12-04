import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { QUESTION_BANK } from "./question-bank.mjs";

const HOST_ACTIONS = new Set(["host_start","host_reveal","host_next","host_end","host_reset"]);
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function reply(body, status=200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}
  });
}
function makeCode() {
  const bytes=randomBytes(6);
  return [...bytes].map(b=>CODE_CHARS[b%CODE_CHARS.length]).join("");
}
function pinMatches(value) {
  const expected=String(process.env.HOST_PIN||"");
  const supplied=String(value||"");
  if (!expected || !supplied || Buffer.byteLength(expected)!==Buffer.byteLength(supplied)) return false;
  try { return timingSafeEqual(Buffer.from(supplied),Buffer.from(expected)); } catch { return false; }
}
function shuffle(items) {
  const a=[...items];
  for(let i=a.length-1;i>0;i--) {
    const j=randomBytes(4).readUInt32BE(0)%(i+1);
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
function chooseQuestions(count) {
  if(!Number.isInteger(count)||count<4||count>8) throw new Error("Choose between 4 and 8 questions.");
  const phish=shuffle(QUESTION_BANK.filter(q=>q.correct===0));
  const legit=shuffle(QUESTION_BANK.filter(q=>q.correct===1));
  let nPhish=Math.floor(count/2), nLegit=Math.floor(count/2);
  if(count%2) { if(randomBytes(1)[0]%2) nPhish++; else nLegit++; }
  return shuffle([...phish.slice(0,nPhish),...legit.slice(0,nLegit)])
    .map(q=>({...q,options:["Phishing","Legitimate"]}));
}
async function rpc(action,payload={}) {
  const rawUrl=String(process.env.SUPABASE_URL||"").trim();
  const secret=String(process.env.SUPABASE_SECRET_KEY||"");
  const legacy=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
  const key=secret||legacy;
  if(!rawUrl||!key) throw new Error("Configure SUPABASE_URL and SUPABASE_SECRET_KEY in Netlify, then redeploy.");
  let projectUrl;
  try {
    const parsed=new URL(rawUrl);
    if(parsed.protocol!=="https:" || parsed.username || parsed.password || parsed.search || parsed.hash)
      throw new Error("invalid URL format");
    let pathname=parsed.pathname; while (pathname.endsWith("/")) pathname=pathname.slice(0,-1);
    // Accept the Project URL or the REST API base URL. The RPC route is appended below.
    if(pathname.endsWith("/rest/v1")) pathname=pathname.slice(0,-8);
    if(pathname!=="" && pathname!=="/") throw new Error("unexpected URL path");
    projectUrl=parsed.origin;
  } catch {
    throw new Error("Invalid SUPABASE_URL. Use only the Supabase Project URL, e.g. https://YOUR-PROJECT-REF.supabase.co. Do not paste a dashboard URL or an RPC endpoint.");
  }
  const headers={apikey:key,"content-type":"application/json",accept:"application/json"};
  if(!secret&&legacy) headers.authorization="Bearer "+legacy;
  const response=await fetch(projectUrl+"/rest/v1/rpc/spot_the_phish_action",{
    method:"POST",headers,body:JSON.stringify({p_action:action,p_payload:payload})
  });
  const raw=await response.text();
  let data={}; try { data=raw?JSON.parse(raw):{}; } catch { data={error:raw||"Invalid database response."}; }
  if(!response.ok) {
    if(data.code==="PGRST125") throw new Error("Supabase rejected the REST API path (PGRST125). In Netlify, set SUPABASE_URL to the Project URL only, e.g. https://YOUR-PROJECT-REF.supabase.co. The app adds /rest/v1/rpc/... automatically.");
    throw new Error(data.message||data.details||data.hint||data.error||"Database request failed ("+response.status+").");
  }
  if(data.error) throw new Error(data.error);
  return data;
}

export default async function handler(request) {
  if(request.method==="OPTIONS") return new Response(null,{status:204});
  if(request.method!=="POST") return reply({error:"Use POST for this endpoint."},405);
  let body;
  try { body=await request.json(); } catch { return reply({error:"Request body must be valid JSON."},400); }
  const action=String(body?.action||"");
  const hostPin=body?.hostPin;
  const participantId=String(body?.participantId||"");
  try {
    if(action==="host_auth") {
      if(!pinMatches(hostPin)) return reply({error:process.env.HOST_PIN?"Incorrect host PIN.":"HOST_PIN is missing from Netlify environment variables."},401);
      const result=await rpc("ensure_session",{gameCode:makeCode()});
      return reply({ok:true,state:result.state});
    }
    if(HOST_ACTIONS.has(action)&&!pinMatches(hostPin))
      return reply({error:process.env.HOST_PIN?"Host authentication failed. Re-enter the host PIN.":"HOST_PIN is missing from Netlify environment variables."},401);

    let rpcAction=action, payload={};
    switch(action) {
      case "host_start":
        rpcAction="start";
        payload={questions:chooseQuestions(Number(body.questionCount))};
        break;
      case "host_reveal": rpcAction="reveal"; break;
      case "host_next": rpcAction="next"; break;
      case "host_end": rpcAction="end"; break;
      case "host_reset": rpcAction="reset"; payload={gameCode:makeCode()}; break;
      case "player_join":
        rpcAction="join";
        payload={
          participantId:participantId||randomUUID(),
          name:String(body.name||"").replace(/[<>\u0000-\u001f]/g,"").trim().slice(0,24),
          gameCode:String(body.gameCode||"").trim().toUpperCase()
        };
        break;
      case "player_answer":
        rpcAction="answer";
        payload={participantId,optionIndex:Number(body.optionIndex)};
        break;
      case "get_state": payload={participantId:participantId||null}; break;
      default: return reply({error:"Unknown game action."},400);
    }
    const result=await rpc(rpcAction,payload);
    if(action==="player_join") return reply({ok:true,participantId:payload.participantId,state:result.state});
    return reply({ok:true,state:result.state});
  } catch(error) {
    return reply({error:error instanceof Error?error.message:"Unexpected server error."},500);
  }
}
export const config={path:"/api",method:["POST","OPTIONS"]};
