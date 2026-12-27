import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker from './worker.js';

function fixture(t, respond, {deferJobs=false}={}) {
    const db=new Map(), calls=[], jobs=[];
    const kv={
        async get(k,opt){
            if (Array.isArray(k)) {
                assert.ok(k.length>0 && k.length<=100);
                return new Map(k.map(key=>[key,db.get(key)??null]));
            }
            const v=db.get(k)??null;
            return opt?.type==='json'?JSON.parse(v):v;
        },
        async put(k,v,opt){ assert.ok(!opt || opt.expirationTtl>=60); db.set(k,v); },
        async delete(k){db.delete(k);},
        async list({prefix,limit=1000}){return {list_complete:true,keys:[...db.keys()].filter(x=>x.startsWith(prefix)).sort().slice(0,limit).map(name=>({name}))};}
    };
    const env={TOPIC_MAP:kv,ADMIN_IDS:'1',SUPERGROUP_ID:'-100123',BOT_TOKEN:'token',WEBHOOK_SECRET:'secret',VERIFY_MODE:'local',PUBLIC_ORIGIN:'https://bot.example',TURNSTILE_SITE_KEY:'test',TURNSTILE_SECRET:'test'};
    let seq=0;
    const ctx={waitUntil(p){jobs.push(p);}};
    const flush=()=>Promise.all(jobs.splice(0));
    t.mock.method(globalThis,'fetch',async (url,options)=>{
        if (url.endsWith('/siteverify')) return Response.json({success:true,hostname:'bot.example',action:'verify',cdata:options.body.get('response')});
        const api=url.split('/').pop(), body=JSON.parse(options.body);
        calls.push({api,...body});
        const override=respond?.(api,body);
        if (override) return Response.json(override);
        return Response.json({ok:true,result:{message_id:++seq,message_thread_id:body.message_thread_id||42}});
    });
    const post=async (body,path='/',secret='secret')=>{
        const res=await worker.fetch(new Request(env.PUBLIC_ORIGIN+path,{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:JSON.stringify(body)}),env,ctx);
        if (!deferJobs) await flush();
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
    const topic=(id,thread=42)=>{
        db.set('user:'+id,JSON.stringify({thread_id:thread,title:'Guest',closed:false}));
        db.set('thread:'+thread,String(id));
        db.set('verified:'+id,'v6');
    };
    const reply=(thread,text)=>send(1,text,{chat:{type:'supergroup',id:-100123},message_thread_id:thread});
    return {send,click,post,env,db,calls,gate,keys,topic,reply,flush};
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

test('trust and older temporary review decisions cannot override a permanent ban',async t=>{
    const f=fixture(t);
    f.db.set('verified:22','v6');
    await f.send(22,'商务推广');
    const review=f.keys('review6:')[0].split(':')[1];
    await f.send(1,'/ban 22');
    await f.send(1,'/trust 22');
    assert.ok(!f.db.has('verified:22') && !f.db.has('white6:22'));
    assert.match(f.calls.at(-1).text,/先解封/);
    const put=t.mock.method(f.env.TOPIC_MAP,'put');
    await f.click(1,'s:temp:'+review);
    assert.ok(!put.mock.calls.some(c=>c.arguments[0]==='banned:22'));
    assert.ok(f.db.has('banned:22'));
    await f.send(1,'/unban 22');
    await f.send(1,'/trust 22');
    assert.equal(f.db.get('verified:22'),'trusted');
    f.db.set('white6:33','1');
    await f.send(1,'/whitelist');
    const buttons=f.calls.at(-1).reply_markup.inline_keyboard.flat();
    assert.deepEqual(buttons.filter(b=>b.callback_data.startsWith('s:untrust:')).map(b=>b.callback_data),['s:untrust:22']);
});

test('punctuation-only conditions cannot match every visitor, including saved rules',async t=>{
    const f=fixture(t);
    await f.send(1,'/addword ...');
    assert.ok(!f.db.has('security6'));
    await f.send(1,'/addword 合作+💰');
    assert.ok(!f.db.has('security6'));
    f.db.set('security6',JSON.stringify({words:['...','合作+💰']}));
    f.db.set('verified:22','v6');
    await f.send(22,'想了解一下合作的细节');
    assert.ok(!f.db.has('banned:22') && f.db.has('user:22'));
    await f.send(1,'/delword ...');
    assert.deepEqual(JSON.parse(f.db.get('security6')).words,['合作+💰']);
});

test('disabling automatic bans also sends repeated messages to review',async t=>{
    const f=fixture(t);
    await f.click(1,'s:toggle:auto');
    f.db.set('verified:22','v6');
    for(let i=0;i<3;i++) await f.send(22,'我想咨询一个小问题');
    assert.ok(!f.db.has('banned:22'));
    assert.equal(f.keys('review6:').length,1);
});

test('lost topic preserves the triggering text through revalidation',async t=>{
    const f=fixture(t,(api,body)=>api==='sendMessage' && body.message_thread_id===701 &&
        {ok:false,description:'Bad Request: message thread not found'});
    f.topic(22,701);
    const text='请帮忙查看之前的订单';
    await f.send(22,text);
    assert.equal(f.keys('pending6:').length,1);
    assert.ok(!f.db.has('last6:22'));
    for (const step of [1,2]) await f.click(22,'v6:'+f.gate(22).answer);
    assert.equal(f.calls.filter(c=>c.message_thread_id===42 && c.text===text).length,1);
    assert.equal(f.keys('pending6:').length,0);
});

test('mark spam targets the last delivered message, including manual approvals',async t=>{
    const f=fixture(t);
    await f.send(1,'/addword 测试广告');
    await f.click(1,'s:toggle:auto');
    f.db.set('verified:22','v6');
    await f.send(22,'上一次是正常的消息');
    const oldHash=f.db.get('last6:22');
    await f.send(22,'测试广告内容一二三');
    const key=f.keys('review6:')[0];
    const {hash}=JSON.parse(f.db.get(key));
    await f.click(1,'s:allow:'+key.split(':')[1]);
    await f.click(1,'adm:spam:22');
    assert.ok(f.db.has('spam6:'+hash));
    assert.ok(!f.db.has('spam6:'+oldHash));
});

test('failed topic changes and replies do not report success or grant media access',async t=>{
    const f=fixture(t,api=>['closeForumTopic','reopenForumTopic','copyMessage'].includes(api) &&
        {ok:false,description:'Bad Request: not enough rights'});
    f.topic(22,702);
    await f.reply(702,'/close');
    assert.equal(JSON.parse(f.db.get('user:22')).closed,false);
    assert.match(f.calls.at(-1).text,/失败/);
    f.db.set('user:22',JSON.stringify({thread_id:702,closed:true}));
    await f.reply(702,'/open');
    assert.equal(JSON.parse(f.db.get('user:22')).closed,true);
    assert.match(f.calls.at(-1).text,/失败/);
    await f.reply(702,'请查收');
    assert.ok(!f.db.has('reply6:22'));
    assert.match(f.calls.at(-1).text,/失败/);
});

test('admin private help describes private commands and validates arguments',async t=>{
    const f=fixture(t);
    await f.send(1,'/help');
    const help=f.calls.at(-1).text;
    assert.match(help,/^\/security /m);
    assert.match(help,/^\/ban 用户ID/m);
    assert.doesNotMatch(help,/\/cleanup|\/close|\*\*/);
    for(const cmd of ['/ban','/trust @someone','/reverify 0','/unban 00022','/threshold 105','/threshold 1.2','/info']) {
        await f.send(1,cmd);
        assert.ok(f.calls.at(-1).text.includes('用法'),cmd);
    }
    assert.ok(!f.db.has('security6'));
    await f.send(1,'/info 22');
    assert.match(f.calls.at(-1).text,/暂无话题|尚未建立话题/);
    f.topic(22,800);
    await f.send(1,'/info@my_bot 22');
    const card=f.calls.at(-1);
    assert.equal(card.chat_id,1);
    assert.equal(card.message_thread_id,undefined);
    assert.match(card.text,/^UID: 22\nTopic ID: 800$/m);
    assert.ok(!f.calls.some(c=>c.api==='copyMessage' || c.api==='createForumTopic'));
});

test('private admin messages separate statistics, instructions and review fields by line',async t=>{
    const f=fixture(t);
    await f.send(1,'/security');
    const home=f.calls.at(-1).text;
    for(const label of ['验证通过','验证失败','封禁','限制媒体','送审']) {
        assert.ok(home.split('\n').some(line=>line.startsWith(label) && line.endsWith('0')),label);
    }
    for (const cmd of ['ban','unban','trust','untrust','reverify']) {
        assert.ok(home.split('\n').includes('/'+cmd+' 用户ID'));
    }
    f.db.set('verified:22','v6');
    await f.send(22,'商务推广\n第二行');
    const id=f.keys('review6:')[0].split(':')[1];
    await f.click(1,'s:item:'+id);
    const review=f.calls.at(-1).text;
    assert.match(review,/^风险分数.*\n命中原因.*\n时间/m);
    assert.ok(review.endsWith('商务推广\n第二行'));
    await f.click(1,'s:reject:'+id);
    await f.send(1,'/banlog');
    assert.match(f.calls.at(-1).text,/^用户.*22\n时间.*\n原因.*人工审核/m);
});

test('long review messages keep their final lines and only attach actions to the last part',async t=>{
    const f=fixture(t);
    f.db.set('verified:22','v6');
    const text='商务推广\n'+'📦'.repeat(2020)+'\n最后一行';
    await f.send(22,text);
    const key=f.keys('review6:')[0];
    const start=f.calls.length;
    await f.click(1,'s:item:'+key.split(':')[1]);
    const parts=f.calls.slice(start).filter(c=>c.api==='sendMessage');
    assert.ok(parts.length>1 && parts.every(c=>c.text.length<=4096 && c.text.isWellFormed()));
    assert.ok(parts.map(p=>p.text).join('').endsWith(text));
    assert.ok(parts.at(-1).reply_markup && parts.slice(0,-1).every(p=>!p.reply_markup));
});

test('topic pages skip stale entries and keep the return page after refresh',async t=>{
    const f=fixture(t);
    await useAccessState(f);
    const idx=Array.from({length:18},(_,n)=>({u:n+20,t:n+800}));
    for (const {u,t:thread} of idx.slice(8)) f.topic(u,thread);
    f.db.set('idx:topics',JSON.stringify(idx));
    await f.send(1,'/menu');
    let menu=f.calls.at(-1);
    const buttons=()=>menu.reply_markup.inline_keyboard.flat();
    const click=async data=>{
        assert.ok(buttons().some(b=>b.callback_data===data),data);
        const start=f.calls.length;
        await f.post({callback_query:{from:{id:1},id:'q',data,message:{
            chat:{type:'private',id:1},message_id:90,reply_markup:menu.reply_markup
        }}});
        menu=f.calls.slice(start).find(c=>c.api==='editMessageText');
        assert.ok(menu);
    };
    assert.equal(buttons().filter(b=>/^t:\d/.test(b.callback_data)).length,8);
    await click('t:list:1');
    await click('t:36:1');
    await click('adm:refresh:36');
    await click('t:list:1');
    assert.ok(buttons().some(b=>b.callback_data==='t:37:1'));
    await click('t:list');
    assert.ok(buttons().some(b=>b.callback_data==='t:28'));
});

test('a private panel separates the three states and keeps special names literal',async t=>{
    const f=fixture(t);
    f.topic(22);
    f.db.set('name6:22','[A] *B* _C_');
    f.db.delete('verified:22');
    f.db.set('banned:22','1');
    f.db.set('user:22',JSON.stringify({thread_id:42,closed:true}));
    await f.post({callback_query:{from:{id:1},id:'q',data:'t:22',message:{chat:{type:'private',id:1},message_id:94}}});
    const view=f.calls.findLast(c=>c.api==='editMessageText');
    assert.ok(!view.parse_mode && view.text.includes('[A] *B* _C_'));
    assert.match(view.text,/验证状态.*未验证\n封禁状态.*已封禁\n对话状态.*已关闭/);
    assert.ok(!view.text.includes('直接发送指令'));
});

for (const privateChat of [true,false]) test('admin buttons in '+(privateChat?'private console':'group topic'),async t=>{
    const f=fixture(t,api=>api==='getChat' && {ok:true,result:{type:'private',id:22,username:'guest_22'}});
    f.topic(22,741);
    const chat=privateChat ? {type:'private',id:1} : {type:'supergroup',id:-100123};
    if (privateChat) await f.send(1,'/menu');
    else await f.reply(741,'/menu');
    let menu=f.calls.at(-1);
    async function press(data) {
        const btn=menu.reply_markup.inline_keyboard.flat().find(b=>b.callback_data===data);
        assert.ok(btn,data);
        const start=f.calls.length;
        await f.post({callback_query:{from:{id:1},id:'q',data:btn.callback_data,message:{
            chat,message_id:99,message_thread_id:privateChat?undefined:741,reply_markup:menu.reply_markup
        }}});
        const calls=f.calls.slice(start);
        const answers=calls.filter(c=>c.api==='answerCallbackQuery');
        assert.equal(answers.length,1,data);
        assert.ok(!answers[0].show_alert,data);
        const edited=calls.find(c=>c.api==='editMessageText');
        if (edited) menu=edited;
        if (privateChat && data==='adm:ban:22') {
            const receipt=calls.find(c=>c.api==='sendMessage');
            assert.match(receipt.text,/用户已封禁\nUID: 22\nTopic ID: 741$/);
            assert.ok(!receipt.parse_mode);
        }
        if (data==='adm:info:22') {
            const card=calls.find(c=>c.api==='sendMessage');
            assert.equal(String(card.chat_id),String(chat.id));
            assert.equal(card.message_thread_id,privateChat?undefined:741);
            assert.equal(card.reply_markup.inline_keyboard[0][0].url,'https://t.me/guest_22');
        }
    }
    if (privateChat) await press('t:22');
    for(const action of ['refresh','info','close','open','trust','untrust','reset','ban','unban','spam']) {
        await press('adm:'+action+':22');
    }
    assert.ok(f.db.has('banned:22'));
    if (privateChat) {
        await press('t:list');
        assert.ok(menu.text.includes('管理控制台'));
    }
});

test('security center home buttons return a response, including topic navigation',async t=>{
    const f=fixture(t);
    f.env.AI={};
    await f.send(1,'/security');
    const menu=f.calls.at(-1);
    for (const {callback_data:data} of menu.reply_markup.inline_keyboard.flat()) {
        const start=f.calls.length;
        await f.post({callback_query:{from:{id:1},id:'q',data,message:{
            chat:{type:'private',id:1},message_id:99,reply_markup:menu.reply_markup
        }}});
        const calls=f.calls.slice(start);
        assert.equal(calls.filter(c=>c.api==='answerCallbackQuery').length,1,data);
        const view=calls.find(c=>c.api==='sendMessage' || c.api==='editMessageText');
        assert.ok(view?.reply_markup,data);
        if (data.startsWith('s:toggle:') || data.startsWith('s:level:')) assert.match(view.text,/已保存/);
        else if (data==='t:list') assert.match(view.text,/管理控制台/);
        else if (data!=='s:home') assert.ok(!view.text.includes('安全中心 v6'),data);
    }
});

test('uneditable private menu reports the failure instead of confirming refresh',async t=>{
    const f=fixture(t,api=>api==='editMessageText' && {ok:false,description:'Bad Request: message to edit not found'});
    await f.post({callback_query:{from:{id:1},id:'q',data:'t:list',message:{chat:{type:'private',id:1},message_id:99}}});
    const answers=f.calls.filter(c=>c.api==='answerCallbackQuery');
    assert.equal(answers.length,1);
    assert.ok(answers[0].show_alert);
    assert.match(answers[0].text,/\/menu/);
});

test('refreshing an unchanged topic is successful',async t=>{
    const f=fixture(t,api=>api==='editMessageText' && {ok:false,description:'Bad Request: message is not modified'});
    f.topic(22);
    await f.post({callback_query:{from:{id:1},id:'q',data:'adm:refresh:22',message:{
        chat:{type:'supergroup',id:-100123},message_thread_id:42,message_id:99
    }}});
    assert.equal(f.calls.at(-1).api,'answerCallbackQuery');
    assert.equal(f.calls.at(-1).show_alert,false);
});

test('non-admin clicks cannot reveal profiles or silently open security settings',async t=>{
    const f=fixture(t);
    f.topic(22);
    for(const data of ['adm:info:22','t:22','s:home']) {
        await f.click(3,data);
        assert.equal(f.calls.at(-1).api,'answerCallbackQuery');
        assert.equal(f.calls.at(-1).show_alert,true);
    }
    assert.ok(!f.calls.some(c=>['getChat','sendMessage','editMessageText'].includes(c.api)));
});

test('user info uses the current public username in the topic and private console',async t=>{
    const f=fixture(t,api=>api==='getChat' && {ok:true,result:{
        id:22,type:'private',first_name:'[昵称] * @not_the_user',username:'new_name',has_private_forwards:true
    }});
    f.topic(22,742);
    f.db.set('name6:22','旧昵称 @old_name');
    await f.reply(742,'/info');
    await f.click(1,'adm:info:22');
    const cards=f.calls.filter(c=>c.api==='sendMessage' && c.text.includes('用户信息'));
    assert.deepEqual(cards.map(c=>[c.chat_id,c.message_thread_id]),[['-100123',742],[1,undefined]]);
    for (const card of cards) {
        assert.equal(card.reply_markup.inline_keyboard[0][0].url,'https://t.me/new_name');
        assert.ok(!card.text.includes('old_name') && !card.text.includes('tg://'));
        assert.match(card.text,/new_name/);
    }
});

test('ID-based contact buttons respect privacy and never infer usernames from nicknames',async t=>{
    let chat={ok:true,result:{id:22,type:'private',first_name:'Name @not_a_username'}};
    const f=fixture(t,api=>api==='getChat' && chat);
    f.topic(22,743);
    f.db.set('name6:22','名字 @stale_name');
    await f.reply(743,'/info');
    assert.equal(f.calls.at(-1).reply_markup.inline_keyboard[0][0].url,'tg://user?id=22');
    chat.result.has_private_forwards=true;
    await f.reply(743,'/info');
    assert.match(f.calls.at(-1).text,/隐私/);
    for (const response of [chat,{ok:false,error_code:403},{ok:true,result:{id:33,type:'private',username:'wrong_user'}}]) {
        chat=response;
        await f.reply(743,'/info');
        const card=f.calls.at(-1);
        assert.ok(!card.reply_markup && !card.text.includes('tg://'));
        assert.match(card.text,/话题.*回复/);
    }
});

test('Telegram rejection of the contact button falls back to a plain info card',async t=>{
    const f=fixture(t,(api,body)=>{
        if (api==='getChat') return {ok:true,result:{id:22,type:'private',first_name:'Guest'}};
        if (api==='sendMessage' && body.reply_markup) return {ok:false,error_code:400,description:'Bad Request: BUTTON_USER_PRIVACY_RESTRICTED'};
    });
    f.topic(22);
    await f.click(1,'adm:info:22');
    const cards=f.calls.filter(c=>c.api==='sendMessage');
    assert.equal(cards.length,2);
    assert.ok(!cards[1].reply_markup);
    assert.match(cards[1].text,/话题.*回复/);
    assert.equal(f.calls.at(-1).api,'answerCallbackQuery');
});

test('failed info delivery alerts the admin without claiming success or retrying rate limits',async t=>{
    const f=fixture(t,api=>api==='sendMessage' && {ok:false,error_code:429});
    f.topic(22);
    await f.click(1,'adm:info:22');
    assert.equal(f.calls.filter(c=>c.api==='sendMessage').length,1);
    const answers=f.calls.filter(c=>c.api==='answerCallbackQuery');
    assert.equal(answers.length,1);
    assert.ok(answers[0].show_alert);
    assert.match(answers[0].text,/失败/);
});

test('old topic buttons and replies cannot affect a remapped user',async t=>{
    const f=fixture(t);
    f.topic(22,705);
    f.db.set('thread:704','22');
    await f.reply(704,'请勿误投');
    assert.ok(!f.calls.some(c=>c.api==='copyMessage'));
    const press=thread=>f.post({callback_query:{id:'panel',from:{id:1},data:'adm:ban:22',message:{
        chat:{type:'supergroup',id:-100123},message_thread_id:thread
    }}});
    await press(704);
    assert.ok(!f.db.has('banned:22'));
    f.db.delete('thread:704');
    await press(704);
    assert.ok(!f.db.has('banned:22'));
    f.db.set('thread:705','33');
    await f.send(22,'此消息不能发到别人的话题');
    assert.ok(!f.calls.some(c=>c.message_thread_id===705 && c.text==='此消息不能发到别人的话题'));
    f.db.set('thread:705','22');
    await press(705);
    assert.ok(f.db.has('banned:22'));
});

test('reset while a verification answer is in flight invalidates the old result',async t=>{
    let reset=false;
    const f=fixture(t,api=>{
        if (reset && api==='answerCallbackQuery') f.db.delete('gate:22');
    });
    await f.send(22,'待验证文字');
    await f.click(22,'v6:'+f.gate(22).answer);
    reset=true;
    await f.click(22,'v6:'+f.gate(22).answer);
    assert.ok(!f.db.has('verified:22') && !f.db.has('user:22'));
});

test('failed approval preserves the review without queuing or marking it as delivered',async t=>{
    let missing=false;
    const f=fixture(t,(api,body)=>api==='sendMessage' && body.message_thread_id===706 && body.text!=='🔎' &&
        {ok:false,description:missing?'Bad Request: message thread not found':'Bad Request: not enough rights'});
    f.topic(22,706);
    await f.send(22,'我想咨询商务推广');
    const key=f.keys('review6:')[0];
    const approve=()=>f.click(1,'s:allow:'+key.split(':')[1]);
    await approve();
    assert.match(f.calls.at(-1).text,/保留审核记录/);
    missing=true;
    await approve();
    assert.ok(f.db.has(key) && f.db.has('gate:22'));
    assert.ok(!f.db.has('last6:22') && !f.keys('pending6:').length);
});

test('delayed albums recheck bans and send a single remaining photo individually',async t=>{
    const f=fixture(t);
    const schedule=globalThis.setTimeout;
    t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>schedule(fn,ms===3000?0:ms,...args));
    for (const id of [22,23]) {
        f.topic(id,700+id);
        f.db.set('reply6:'+id,'1');
        f.db.set('last6:'+id,'previous');
    }
    const album=id=>f.send(id,undefined,{media_group_id:'album',photo:[{file_id:'photo'+id}]});
    await album(22);
    assert.ok(f.calls.some(c=>c.api==='sendPhoto' && c.photo==='photo22' && c.message_thread_id===722));
    assert.ok(!f.db.has('last6:22'));
    const put=f.env.TOPIC_MAP.put;
    t.mock.method(f.env.TOPIC_MAP,'put',async (...args)=>{
        await put(...args);
        if (args[0].startsWith('mg:')) f.db.set('banned:23','1');
    });
    await album(23);
    assert.ok(!f.calls.some(c=>c.api==='sendMediaGroup' || c.photo==='photo23'));
    assert.equal(f.db.get('last6:23'),'previous');
});

test('album arrivals are sorted by message ID and delivered once with captions',async t=>{
    const f=fixture(t,null,{deferJobs:true});
    await useAccessState(f);
    const schedule=globalThis.setTimeout;
    t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>schedule(fn,ms===3000?0:ms,...args));
    f.topic(22,723);
    f.db.set('reply6:22','1');
    await Promise.all([12,11,12].map(id=>f.send(22,undefined,{
        message_id:id,media_group_id:'album',caption:'图片'+id,photo:[{file_id:'file'+id}]
    })));
    assert.ok(!f.keys('mg:').length);
    await f.flush();
    const albums=f.calls.filter(c=>c.api==='sendMediaGroup');
    assert.equal(albums.length,1);
    assert.equal(albums[0].message_thread_id,723);
    assert.deepEqual(albums[0].media,[
        {type:'photo',media:'file11',caption:'图片11'},
        {type:'photo',media:'file12',caption:'图片12'}
    ]);
    assert.ok(!f.keys('mg:').length);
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

async function useAccessState(f) {
    const {AccessState}=await import('./worker.js');
    const objects=new Map();
    f.env.ACCESS_STATE={idFromName:id=>id,get(id){
        if(!objects.has(id)) {
            const storage=new Map();
            storage.put=storage.set.bind(storage);
            storage.setAlarm=()=>{};
            let tail=Promise.resolve();
            const instance=new AccessState({storage,blockConcurrencyWhile(fn){
                const next=tail.then(fn);
                tail=next.catch(()=>{});
                return next;
            }},f.env);
            objects.set(id,{fetch:(url,options)=>instance.fetch(new Request(url,options))});
        }
        return objects.get(id);
    }};
}

test('ban log unban restores access, updates the keyboard and keeps history',async t=>{
    const f=fixture(t);
    await useAccessState(f);
    f.db.set('verified:22','v6');
    await f.send(22,'博彩代理');
    await f.send(1,'/ban 33');
    await f.send(1,'/security');
    const buttons=msg=>msg.reply_markup.inline_keyboard.flat();
    await f.click(1,buttons(f.calls.at(-1)).find(b=>b.text==='封禁日志').callback_data);
    const log=f.calls.at(-1);
    const data=buttons(log).find(b=>b.callback_data==='s:unban:22').callback_data;
    await f.click(22,data);
    assert.ok(f.db.has('banned:22'));
    await f.post({callback_query:{id:'unban',from:{id:1},data,message:{
        message_id:91,chat:{type:'private',id:1},text:log.text,reply_markup:log.reply_markup
    }}});
    assert.ok(!f.db.has('banned:22') && !f.db.has('verified:22'));
    assert.ok(f.calls.some(c=>c.chat_id===1 && /已解封该用户\n用户：.*22\n.*\/start/.test(c.text)));
    assert.equal(f.keys('log6:').length,2);
    // Simulate an edge still listing the deleted KV key.
    f.db.set('banned:22','1');
    await f.send(22,'你好，我想咨询一下');
    for (const step of [1,2]) {
        assert.equal(f.gate(22).step,step);
        await f.click(22,'v6:'+f.gate(22).answer);
    }
    assert.ok(f.calls.some(c=>c.chat_id==='-100123' && c.text==='你好，我想咨询一下'));
    const edit=f.calls.find(c=>c.api==='editMessageReplyMarkup' && c.message_id===91);
    assert.ok(edit);
    await f.send(1,'/banlog');
    const history=f.calls.at(-1);
    assert.match(history.text,/22.*当前未封禁/);
    await f.send(1,'/blacklist');
    for (const msg of [edit,history,f.calls.at(-1)]) {
        assert.ok(!buttons(msg).some(b=>b.callback_data===data));
        assert.ok(buttons(msg).some(b=>b.callback_data==='s:unban:33'));
        assert.ok(buttons(msg).some(b=>b.callback_data==='s:home'));
    }
});

test('failed unban leaves the button intact and alerts the admin once',async t=>{
    const f=fixture(t);
    f.db.set('banned:22','1');
    t.mock.method(f.env.TOPIC_MAP,'delete',async ()=>{throw new Error('KV unavailable');});
    t.mock.method(console,'error',()=>{});
    const data='s:unban:22';
    await f.post({callback_query:{id:'unban',from:{id:1},data,message:{
        message_id:91,chat:{type:'private',id:1},reply_markup:{inline_keyboard:[[{text:'解封 22',callback_data:data}]]}
    }}});
    assert.ok(f.db.has('banned:22'));
    assert.ok(!f.calls.some(c=>c.api==='editMessageReplyMarkup' || c.text?.includes('已解封')));
    const answers=f.calls.filter(c=>c.api==='answerCallbackQuery');
    assert.equal(answers.length,1);
    assert.equal(answers[0].show_alert,true);
});

test('stale KV after Mini App verification does not trigger another challenge',async t=>{
    const f=fixture(t);
    await useAccessState(f);
    delete f.env.VERIFY_MODE;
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
