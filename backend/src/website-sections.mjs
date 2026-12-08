export const sectionDefaults={
 fabrication:{heading:'Fabrication',text:'',caption:'Measuring an original gear before fabrication.',photos:[{id:'fabrication-gear-measurement',src:'/assets/fabrication-gear-measurement.jpg',alt:'Caliper measuring an existing plastic gear'}]},
 paintwork:{heading:'Paintwork',text:'Available off-site. Tell us what you need painted and we’ll discuss the scope and next steps.',caption:'',photos:[{id:'paintwork-c-class',src:'/assets/paintwork-c-class.jpg',alt:'Side-angle view of a Mercedes-Benz C-Class'},{id:'paintwork-daylight-front',src:'/assets/paintwork-daylight-front.jpg',alt:'Mercedes-Benz in daylight, front and side view'},{id:'paintwork-masked-process',src:'/assets/paintwork-masked-process.jpg',alt:'Mercedes-Benz with windows masked for paintwork'},{id:'paintwork-daylight-rear',src:'/assets/paintwork-daylight-rear.jpg',alt:'Mercedes-Benz in daylight, rear and side view'}]}
};
export const sectionEscape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function sectionHtml(key,data){
 const e=sectionEscape,width=key==='paintwork'?760:960;
 const text=data.text?'<p style="white-space:pre-line">'+e(data.text)+'</p>':'';
 const caption=data.caption?'<figcaption style="padding-top:16px;white-space:pre-line">'+e(data.caption)+'</figcaption>':'';
 const pictures=data.photos.length?'<div data-photo-gallery aria-label="'+e(data.heading)+' photos">'+data.photos.map(p=>'<img src="'+e(p.src)+'" alt="'+e(p.alt)+'" loading="lazy" style="display:block;width:100%;height:auto;border-radius:12px">').join('')+'</div>':'';
 const figure=pictures||caption?'<figure style="margin:0;max-width:'+width+'px">'+pictures+caption+'</figure>':'';
 return '<section class="section" id="'+key+'" aria-labelledby="'+key+'-title"><div class="work-heading"><h2 id="'+key+'-title">'+e(data.heading)+'</h2></div>'+text+figure+'</section>';
}
export async function renderWebsiteSections(html,env){if(!env.DB)return html;try{const rows=(await env.DB.prepare('SELECT section_key,published_json FROM website_sections WHERE published_json IS NOT NULL').all()).results;for(const row of rows){if(!sectionDefaults[row.section_key])continue;const data=JSON.parse(row.published_json);html=html.replace(new RegExp('<section class="section" id="'+row.section_key+'"[\\s\\S]*?<\\/section>'),()=>sectionHtml(row.section_key,data));}return html;}catch{return html;}}
