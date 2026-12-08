// Invoice amounts use integer arithmetic throughout. USD is the only supported currency.
const MAX_CENTS=1000000000n;
function decimal(value,places,label){
 if(typeof value!=='string'||value.length>32||!new RegExp('^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,'+places+'})?$').test(value))throw new Error(label+' must be a non-negative decimal string with at most '+places+' decimal places.');
 const [whole,fraction='']=value.split('.');return BigInt(whole)*10n**BigInt(places)+BigInt(fraction.padEnd(places,'0'));
}
function canonical(value,places){const scale=10n**BigInt(places),fraction=(value%scale).toString().padStart(places,'0').replace(/0+$/,'');return (value/scale).toString()+(fraction?'.'+fraction:'');}
function boundedInvoiceCents(value,label){if(value<0n||value>MAX_CENTS)throw new Error(label+' exceeds the $10,000,000 invoice limit.');return Number(value);}
function halfUp(value,divisor){return (value+divisor/2n)/divisor;}
export function invoiceLaborRateCents(value){
 return boundedInvoiceCents(decimal(value,2,'Hourly rate'),'Hourly rate');
}
const invoicePartConditions=['new','used','reconditioned','rebuilt','remanufactured'];
const invoiceCrashPartOrigins=['OEM','non-OEM aftermarket'];
export function calculateInvoice(d){
 if(!d||typeof d!=='object'||Array.isArray(d))throw new Error('Invoice must be an object.');
 if(d.currency!=='USD')throw new Error('Currency must be USD.');
 if(d.status!==undefined&&d.status!=='draft')throw new Error('Save the draft before issuing an invoice.');
 if(!Array.isArray(d.items)||d.items.length<1||d.items.length>50)throw new Error('Add between 1 and 50 invoice items.');
 const rate=decimal(d.tax_rate,3,'Tax rate');if(rate>100000n)throw new Error('Tax rate must be between 0 and 100 percent.');
 let subtotal=0n,taxableSubtotal=0n,parts=0n,labor=0n;
 const items=d.items.map((item,index)=>{
  const label='Item '+(index+1);if(!item||typeof item!=='object'||Array.isArray(item))throw new Error(label+' must be an object.');
  if(!['parts','labor'].includes(item.kind))throw new Error(label+' must be parts or labor.');
  if(typeof item.description!=='string'||!item.description.trim()||item.description.length>500)throw new Error(label+' needs a description of at most 500 characters.');
  if(typeof item.taxable!=='boolean')throw new Error(label+' taxable must be true or false.');
  const quantity=decimal(item.quantity,3,label+' quantity');if(quantity<=0n||quantity>100000000n)throw new Error(label+' quantity must be greater than 0 and at most 100000.');
  const unitPrice=decimal(item.unit_price,2,label+' unit price');boundedInvoiceCents(unitPrice,label+' unit price');
  const lineTotal=halfUp(quantity*unitPrice,1000n);boundedInvoiceCents(lineTotal,label+' total');subtotal+=lineTotal;if(item.taxable)taxableSubtotal+=lineTotal;
  const result={kind:item.kind,description:item.description.trim(),quantity:canonical(quantity,3),unit_price:(unitPrice/100n).toString()+'.'+(unitPrice%100n).toString().padStart(2,'0'),taxable:item.taxable,unit_price_cents:Number(unitPrice),line_total_cents:Number(lineTotal)};
  if(item.kind==='parts'){
   parts+=lineTotal;
   if(item.part_condition){
    if(!invoicePartConditions.includes(item.part_condition))throw new Error(label+' needs a listed part condition.');
    result.part_condition=item.part_condition;
   }
   if(item.crash_part_origin){
    if(!invoiceCrashPartOrigins.includes(item.crash_part_origin))throw new Error(label+' needs a listed crash part origin.');
    result.crash_part_origin=item.crash_part_origin;
   }
  }else labor+=lineTotal;
  return result;
 });
 const tax=halfUp(taxableSubtotal*rate,100000n);
 return {currency:'USD',status:'draft',items,tax_rate:canonical(rate,3),parts_cents:boundedInvoiceCents(parts,'Parts'),labor_cents:boundedInvoiceCents(labor,'Labor'),subtotal_cents:boundedInvoiceCents(subtotal,'Subtotal'),taxable_subtotal_cents:boundedInvoiceCents(taxableSubtotal,'Taxable subtotal'),tax_cents:boundedInvoiceCents(tax,'Tax'),total_cents:boundedInvoiceCents(subtotal+tax,'Total')};
}
