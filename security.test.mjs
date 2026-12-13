import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker from './worker.js';

function fixture(t) {
    const db=new Map(), calls=[], jobs=[];
    const kv={
        async get(k,opt){ const v=db.get(k)??null; return opt?.type==='json'?JSON.parse(v):v; },
        async put(k,v,opt){ assert.ok(!opt || opt.expirationTtl>=60); db.set(k,v); },
        async delete(k){db.delete(k);},
        async list({prefix,limit=1000}){return {list_complete:true,keys:[...db.keys()].filter(x=>x.startsWith(prefix)).sort().slice(0,limit).map(name=>({name}))};}
    };
    const env={TOPIC_MAP:kv,ADMIN_IDS:'1',SUPERGROUP_ID:'-100123',BOT_TOKEN:'token',WEBHOOK_SECRET:'secret',VERIFY_MODE:'local',PUBLIC_ORIGIN:'https://bot.example',TURNSTILE_SITE_KEY:'test',TURNSTILE_SECRET:'test'};
    let seq=0;
    const ctx={waitUntil(p){jobs.push(p);}};
    t.mock.method(globalThis,'fetch',async (url,options)=>{
        if (url.endsWith('/siteverify')) return Response.json({success:true,hostname:'bot.example',action:'verify',cdata:options.body.get('response')});
        const api=url.split('/').pop(), body=JSON.parse(options.body);
        calls.push({api,...body});
        return Response.json({ok:true,result:{message_id:++seq,message_thread_id:body.message_thread_id||42}});
    });
    const post=async (body,path='/',secret='secret')=>{
        const res=await worker.fetch(new Request(env.PUBLIC_ORIGIN+path,{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:JSON.stringify(body)}),env,ctx);
        await Promise.all(jobs.splice(0));
        return res.status;
    };
    const privateChat=id=>({type:'private',id});
    const send=(id,text,extra={})=>post({message:{chat:privateChat(id),from:{id,first_name:'Guest'},message_id:++seq,text,...extra}});
    const click=(id,data)=>post({callback_query:{from:{id},id:'q',data,message:{chat:privateChat(id)}}});
    const gate=id=>{
        const g=JSON.parse(db.get('gate:'+id));
        return JSON.parse(db.get('step2:'+g.nonce)||'null') || g;
    };
    const keys=prefix=>[...db.keys()].filter(k=>k.startsWith(prefix));
    return {send,click,post,env,db,calls,gate,keys};
}

test('Webhook secret required before side effects',async t=>{
    const f=fixture(t);
    assert.equal(await f.post({},'/','wrong'),403);
    delete f.env.WEBHOOK_SECRET;
    assert.equal(await f.post({}),503);
    assert.equal(f.calls.length,0);
});
test('v5 revalidation and pending ad are checked before topic creation',async t=>{
    const f=fixture(t);
    f.db.set('verified:2','1');
    await f.send(2,'高 💰 价.收\u200bＵ 联系 @seller');
    for (const step of [1,2]) {
        assert.equal(f.gate(2).step,step);
        await f.click(2,'v6:'+f.gate(2).answer);
    }
    assert.equal(f.db.get('banned:2'),'1');
    assert.ok(!f.db.has('verified:2'));
    assert.ok(!f.calls.some(x=>x.api==='createForumTopic'));
    const before=f.calls.length;
    await f.send(2,'你好');
    assert.equal(f.calls.length,before);
    await f.send(1,'/unban 2');
    assert.ok(!f.db.has('banned:2'));
});
test('failure cooldown and stale callbacks',async t=>{
    const f=fixture(t);
    for(let n=0;n<3;n++) {
        await f.send(2,'/start');
        const g=f.gate(2);
        await f.click(2,'v6:'+g.tokens.find(x=>x!==g.answer));
        await f.click(2,'v6:'+g.answer);
    }
    assert.ok(f.db.has('cool:2') && !f.db.has('verified:2'));
});
test('signed Mini App data, Turnstile binding and replay rejection',async t=>{
    const f=fixture(t);
    delete f.env.VERIFY_MODE;
    await f.send(2,'你好，支持 USDT 付款吗？');
    const token=f.gate(2).nonce, path='/verify?n='+token;
    const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:2})});
    const key=createHmac('sha256','WebAppData').update('token').digest();
    const mac=createHmac('sha256',key).update([...p].map(pair=>pair.join('=')).join('\n')).digest('hex');
    p.set('hash',mac);
    const data=p.toString();
    assert.equal(await f.post({token,data:data+'x'},path),403);
    assert.equal(await f.post({token:'wrong',data},path),403);
    assert.equal(await f.post({token,data},path),200);
    assert.equal(await f.post({token,data},path),403);
    assert.equal(f.db.get('verified:2'),'v6');
    assert.ok(f.calls.some(c=>c.chat_id==='-100123' && c.text?.includes('USDT')));
});
test('hidden link review is admin-only and approved once',async t=>{
    const f=fixture(t); f.db.set('verified:2','v6');
    await f.send(2,'查看材料',{entities:[{type:'text_link',url:'https://example.org',offset:0,length:4}]});
    const key=f.keys('review6:')[0];
    assert.ok(key && !f.db.has('user:2'));
    const cmd='s:allow:'+key.split(':')[1];
    await f.click(2,cmd);
    assert.ok(f.db.has(key));
    await f.click(1,cmd);
    await f.click(1,cmd);
    assert.ok(!f.db.has(key));
    assert.equal(f.calls.filter(c=>c.chat_id==='-100123' && c.text?.includes('example.org')).length,1);
});
test('media unlock after admin reply, captions still filtered',async t=>{
    const f=fixture(t); f.db.set('verified:2','v6');
    await f.send(2,undefined,{photo:[{}]});
    assert.ok(!f.db.has('user:2'));
    await f.send(2,'你好，有个问题想请教');
    await f.send(1,'请讲',{chat:{type:'supergroup',id:-100123},message_thread_id:42});
    assert.ok(f.db.has('reply6:2'));
    await f.send(2,undefined,{photo:[{}]});
    assert.ok(f.calls.some(x=>x.api==='forwardMessage'));
    await f.send(2,undefined,{photo:[{}],caption:'博彩代理 联系 @casino'});
    assert.ok(f.db.has('banned:2'));
});
test('custom rules, trusted users, AI review and emergency mode',async t=>{
    const f=fixture(t); f.env.RAID_LIMIT=2;
    f.env.AI={run:async()=>({response:'SPAM'})};
    await f.send(1,'/security');
    assert.ok(f.calls.some(x=>x.text?.includes('安全中心')));
    await f.click(1,'s:toggle:ai');
    await f.send(1,'/addword re:^测试[甲乙]');
    for(const id of [2,3,4]) f.db.set('verified:'+id,'v6');
    await f.send(4,'普通文本样本');
    assert.equal(f.keys('review6:').length,1);
    await f.send(2,'测试甲'); await f.send(3,'测试乙');
    assert.ok(f.db.has('raid6'));
    f.db.set('verified:5','trusted');
    await f.send(5,'测试甲');
    assert.ok(f.db.has('user:5'));
});
test('cross-user template and manual spam marking',async t=>{
    const f=fixture(t);
    for(const id of [2,3,4,5]) f.db.set('verified:'+id,'v6');
    for(const id of [2,3,4]) await f.send(id,'这是重复发送的内容样本');
    assert.equal(f.keys('review6:').length,1);
    await f.click(1,'s:mark:'+f.keys('review6:')[0].split(':')[1]);
    await f.send(5,'这是重复发送的内容样本');
    assert.ok(f.db.has('banned:5'));
});

test('first-step token cannot solve second step',async t=>{
    const f=fixture(t);
    await f.send(2,'/start');
    const token=f.gate(2).answer;
    await f.click(2,'v6:'+token);
    await f.click(2,'v6:'+token);
    assert.equal(f.gate(2).step,2);
    assert.ok(!f.db.has('verified:2'));
});
test('emergency holds even previously answered users',async t=>{
    const f=fixture(t);
    f.db.set('verified:2','v6'); f.db.set('reply6:2','1');
    await f.click(1,'s:extend');
    await f.send(2,'你好');
    assert.equal(f.keys('review6:').length,1);
    assert.ok(!f.db.has('user:2'));
    await f.click(1,'s:resume');
    await f.send(2,'你好');
    assert.ok(f.db.has('user:2'));
});
test('all advertising categories are held or blocked before topic creation',async t=>{
    const f=fixture(t);
    let id=10;
    for(const text of ['博彩代理','裸聊服务','刷单返利','高价收U','跑分招募','加入频道','机器人推广','扫码添加','商务推广','领取福利']) {
        f.db.set('verified:'+id,'v6');
        const before=f.keys('review6:').length;
        await f.send(id,text);
        assert.ok(f.db.has('banned:'+id) || f.keys('review6:').length>before,text);
        assert.ok(!f.db.has('user:'+id));
        id++;
    }
});

 test('stale KV after Mini App verification does not trigger another challenge',async t=>{
    const {AccessState}=await import('./worker.js');
    const f=fixture(t), objects=new Map();
    delete f.env.VERIFY_MODE;
    f.env.ACCESS_STATE={idFromName:id=>id,get(id){
        if(!objects.has(id)) {
            const storage=new Map();
            storage.put=storage.set.bind(storage);
            storage.setAlarm=()=>{};
            const instance=new AccessState({storage,blockConcurrencyWhile:fn=>fn()},f.env);
            objects.set(id,{fetch:(url,options)=>instance.fetch(new Request(url,options))});
        }
        return objects.get(id);
    }};
    await f.send(2,'/start');
    const token=f.gate(2).nonce;
    const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:2})});
    const key=createHmac('sha256','WebAppData').update('token').digest();
    p.set('hash',createHmac('sha256',key).update([...p].map(pair=>pair.join('=')).join('\n')).digest('hex'));
    assert.equal(await f.post({token,data:p.toString()},'/verify?n='+token),200);
    f.db.delete('verified:2');
    f.db.set('needs_verify:2','1');
    await f.send(2,'hello');
    assert.ok(f.calls.some(x=>x.chat_id==='-100123' && x.text==='hello'));
    assert.equal(f.calls.filter(x=>x.text?.startsWith('请在 5 分钟')).length,1);
    await f.send(1,'/reverify 2');
    f.db.set('verified:2','v6');
    await f.send(2,'again');
    assert.ok(f.db.has('gate:2'));
    assert.ok(!f.calls.some(x=>x.chat_id==='-100123' && x.text==='again'));
});

test('admin lists identify the sender before a topic exists and retain numeric callback IDs',async t=>{
    const f=fixture(t);
    const from={id:22,first_name:'小明',last_name:'Chen',username:'ming_22'};
    f.db.set('verified:22','v6');
    await f.send(22,'商务推广',{from});
    const buttons=()=>f.calls.at(-1).reply_markup.inline_keyboard.flat();
    await f.send(1,'/review');
    const item=buttons().find(x=>x.callback_data.startsWith('s:item:'));
    assert.match(item.text,/小明 Chen @ming_22 · 22/);
    await f.click(1,item.callback_data);
    assert.match(f.calls.at(-1).text,/小明 Chen @ming_22 · 22/);
    await f.click(1,buttons().find(x=>x.callback_data.startsWith('s:reject:')).callback_data);
    for(const cmd of ['/banlog','/blacklist']) {
        await f.send(1,cmd);
        assert.match(buttons().find(x=>x.callback_data==='s:unban:22').text,/小明 Chen @ming_22 · 22/);
    }
    await f.send(1,'/unban 22');
    await f.send(1,'/trust 22');
    await f.send(1,'/whitelist');
    assert.match(buttons().find(x=>x.callback_data==='s:untrust:22').text,/小明 Chen @ming_22 · 22/);
});
test('legacy lists fall back to topic title or numeric ID',async t=>{
    const f=fixture(t);
    f.db.set('user:32',JSON.stringify({title:'历史联系人'}));
    for(const id of [32,33]) f.db.set('banned:'+id,'1');
    await f.send(1,'/blacklist');
    const keys=f.calls.at(-1).reply_markup.inline_keyboard.flat();
    assert.equal(keys.find(x=>x.callback_data==='s:unban:32').text,'解封 历史联系人 · 32');
    assert.equal(keys.find(x=>x.callback_data==='s:unban:33').text,'解封 33');
});
