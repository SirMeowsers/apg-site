import {sqliteTable,text,integer,index,uniqueIndex,primaryKey,check} from 'drizzle-orm/sqlite-core';import {sql} from 'drizzle-orm';
export const jobs=sqliteTable('jobs',{complaint:text().notNull().default(''),finding:text().notNull().default(''),work_done:text().notNull().default(''),id:text().primaryKey(),title:text().notNull(),vehicle:text().notNull(),description:text().notNull(),status:text().notNull(),author_id:text().notNull(),created_at:text().notNull(),updated_at:text().notNull(),published_at:text()},t=>[check('jobs_status_check',sql`${t.status} IN ('draft','published','archived')`),index('jobs_public').on(t.status,t.published_at)]);
export const photos=sqliteTable('photos',{id:text().primaryKey(),job_id:text().notNull().references(()=>jobs.id),object_key:text().notNull().unique(),content_type:text().notNull(),byte_size:integer().notNull(),created_at:text().notNull()},t=>[index('photos_job').on(t.job_id)]);
export const shop_status=sqliteTable('shop_status',{singleton:integer().primaryKey(),value:integer().notNull(),updated_at:text().notNull(),updated_by:text().notNull()},t=>[check('status_singleton',sql`${t.singleton}=1`),check('status_value',sql`${t.value} BETWEEN 0 AND 6`)]);
export const customers=sqliteTable('customers',{id:text().primaryKey(),display_name:text().notNull(),created_at:text().notNull()});
export const customer_memberships=sqliteTable('customer_memberships',{user_id:text().notNull(),customer_id:text().notNull().references(()=>customers.id)},t=>[primaryKey({columns:[t.user_id,t.customer_id]})]);
export const staff_customer_access=sqliteTable('staff_customer_access',{user_id:text().notNull(),customer_id:text().notNull().references(()=>customers.id)},t=>[primaryKey({columns:[t.user_id,t.customer_id]})]);
export const vehicles=sqliteTable('vehicles',{id:text().primaryKey(),customer_id:text().notNull().references(()=>customers.id),label:text().notNull(),year:integer(),make:text().notNull().default(''),model:text().notNull().default(''),trim:text().notNull().default(''),engine:text().notNull().default(''),transmission:text().notNull().default('unknown'),body_style:text().notNull().default('unknown'),created_at:text().notNull(),blueprint_key:text(),blueprint_revision:integer().notNull().default(0)},t=>[index('customer_vehicles').on(t.customer_id)]);
export const service_records=sqliteTable('service_records',{map_points:text().notNull().default('[]'),revision:integer().notNull().default(1),service_area:text().notNull().default('general'),mileage:integer(),invoice_snapshot:text(),id:text().primaryKey(),vehicle_id:text().notNull().references(()=>vehicles.id),title:text().notNull(),customer_summary:text().notNull(),staff_notes:text().notNull().default(''),status:text().notNull(),service_date:text().notNull(),updated_at:text().notNull(),updated_by:text().notNull()},t=>[check('service_status',sql`${t.status} IN ('planned','in_progress','completed')`),index('vehicle_records').on(t.vehicle_id,t.service_date)]);
export const garage_setup_requests=sqliteTable('garage_setup_requests',{id:text().primaryKey(),user_id:text().notNull().unique(),account_email:text().notNull(),display_name:text().notNull(),vehicle_label:text().notNull(),status:text().notNull(),revision:integer().notNull().default(1),created_at:text().notNull(),reviewed_at:text(),reviewed_by:text(),customer_id:text().references(()=>customers.id)},t=>[check('garage_setup_status',sql`${t.status} IN ('pending','approved','declined')`),index('garage_setup_pending').on(t.status,t.created_at)]);
export const garage_setup_reviews=sqliteTable('garage_setup_reviews',{id:text().primaryKey(),request_id:text().notNull().references(()=>garage_setup_requests.id),owner_id:text().notNull(),customer_id:text().references(()=>customers.id),decision:text().notNull(),revision:integer().notNull().default(1),created_at:text().notNull()},t=>[check('garage_setup_review_decision',sql`${t.decision} IN ('approved','declined','reopened')`)]);

export const garage_profiles=sqliteTable('garage_profiles',{user_id:text().primaryKey(),customer_id:text().notNull().unique().references(()=>customers.id)});

export const invoice_drafts=sqliteTable('invoice_drafts',{id:text().primaryKey(),vehicle_id:text().notNull().references(()=>vehicles.id),customer_name:text().notNull(),vehicle_label:text().notNull(),invoice_date:text().notNull(),notes:text().notNull().default(''),calculation_json:text().notNull(),revision:integer().notNull().default(1),created_at:text().notNull(),updated_at:text().notNull(),updated_by:text().notNull(),
 status:text().notNull().default('draft'),issued_at:text(),issued_by:text(),
 service_record_id:text().references(()=>service_records.id,{onDelete:'set null'}),service_label:text(),authorization_reference:text().notNull().default('')
},t=>[index('invoice_drafts_vehicle').on(t.vehicle_id,t.updated_at)]);
export const invoice_settings=sqliteTable('invoice_settings',{
 id:text().primaryKey(),labor_rate_cents:integer().notNull(),revision:integer().notNull(),updated_at:text().notNull(),updated_by:text().notNull()
},t=>[check('shop_invoice_settings',sql`${t.id} = 'shop' AND ${t.labor_rate_cents} BETWEEN 0 AND 1000000000 AND ${t.revision} > 0`)]);

export const inquiries=sqliteTable('inquiries',{photo_key:text(),photo_type:text(),id:text().primaryKey(),request_id:text().notNull().unique(),payload_hash:text().notNull(),name:text().notNull(),vehicle:text().notNull(),type:text().notNull(),details:text().notNull(),contact_method:text().notNull(),contact:text().notNull(),status:text().notNull().default('new'),revision:integer().notNull().default(1),created_at:text().notNull(),updated_at:text().notNull(),updated_by:text()},t=>[check('inquiry_status',sql`${t.status} IN ('new','in_progress','closed')`),check('inquiry_contact_method',sql`${t.contact_method} IN ('email','phone')`),index('inquiries_created').on(t.created_at),index('inquiries_status').on(t.status,t.created_at)]);
export const inquiry_reads=sqliteTable('inquiry_reads',{inquiry_id:text().notNull().references(()=>inquiries.id),user_id:text().notNull(),read_at:text().notNull()},t=>[primaryKey({columns:[t.inquiry_id,t.user_id]})]);
export const inquiry_rate_limits=sqliteTable('inquiry_rate_limits',{bucket:text().primaryKey(),count:integer().notNull(),expires_at:text().notNull()},t=>[index('inquiry_limits_expiry').on(t.expires_at)]);

export const visit_settings=sqliteTable('visit_settings',{id:integer().primaryKey(),hours:text().notNull(),walk_ins:text().notNull()});
export const apg_accounts=sqliteTable('apg_accounts',{
 id:text().primaryKey(),principal:text().notNull().unique(),email:text().notNull().unique(),
 first_name:text().notNull().default(''),last_initial:text().notNull().default(''),phone:text().notNull().default(''),
 password_hash:text(),recovery_hash:text(),claim_hash:text().unique(),claim_expires:text(),
 created_at:text().notNull(),updated_at:text().notNull()
});
export const apg_sessions=sqliteTable('apg_sessions',{
 token_hash:text().primaryKey(),account_id:text().notNull().references(()=>apg_accounts.id),expires_at:text().notNull()
},t=>[index('apg_sessions_account').on(t.account_id),index('apg_sessions_expires').on(t.expires_at)]);
export const apg_desk_grants=sqliteTable('apg_desk_grants',{
 email:text().primaryKey(),account_id:text().references(()=>apg_accounts.id),claim_hash:text().unique(),expires_at:text(),created_at:text().notNull(),
 scope:text().notNull().default('desk')
});
export const apg_machine=sqliteTable('apg_machine',{
 id:integer().primaryKey(),pair_hash:text(),expires_at:text(),token_hash:text(),last_sync:text()
});
export const apg_auth_limits=sqliteTable('apg_auth_limits',{
 bucket:text().primaryKey(),count:integer().notNull(),expires_at:text().notNull()
},t=>[index('apg_auth_limits_expiry').on(t.expires_at)]);

export const apg_intakes=sqliteTable('apg_intakes',{request_id:text().primaryKey(),payload_hash:text().notNull()});
export const apg_desk_passes=sqliteTable('apg_desk_passes',{
 id:text().primaryKey(),label:text().notNull(),claim_hash:text().unique(),expires_at:text().notNull(),
 account_id:text().references(()=>apg_accounts.id),revoked:integer().notNull().default(0),created_at:text().notNull(),
 scope:text().notNull().default('desk')
});
// A walk-in may use an email already registered online. The new shop record
// stays separate until the customer presents the counter code and signs in.
export const apg_walkins=sqliteTable('apg_walkins',{
 id:text().primaryKey(),email:text().notNull(),first_name:text().notNull(),last_initial:text().notNull(),phone:text().notNull(),
 customer_id:text().notNull().references(()=>customers.id),vehicle:text().notNull().default(''),claim_hash:text().unique(),
 expires_at:text().notNull(),created_at:text().notNull(),linked_at:text()
},t=>[index('apg_walkins_email').on(t.email,t.linked_at)]);

export const blueprint_requests=sqliteTable('blueprint_requests',{
  id:text().primaryKey(), identity_key:text().notNull().unique(), identity_json:text().notNull(),
  status:text().notNull().default('queued'), revision:integer().notNull().default(1),
  attempts:integer().notNull().default(0), due_at:integer().notNull().default(0), lease_token:text(),
  candidates_json:text().notNull().default('[]'), previewed_json:text().notNull().default('{}'),
  approved_json:text(), updated_at:text().notNull()
},t=>[
  check('blueprint_request_status',sql`${t.status} IN ('queued','searching','review','unavailable','approved')`),
  index('blueprint_requests_updated').on(t.updated_at,t.id),
  index('blueprint_requests_due').on(t.due_at,t.id).where(sql.raw("(status IN ('queued','unavailable','searching') OR (status='review' AND attempts>0)) AND json_extract(identity_json,'$.needsBodyStyle') IS NOT 1"))
]);

export const repair_documents=sqliteTable('repair_documents',{
  id:text().primaryKey(), transaction_id:text().notNull().references(()=>repair_documents.id),
  vehicle_id:text().notNull().references(()=>vehicles.id), sequence:integer().notNull(),
  kind:text().notNull(), payload_json:text().notNull(), request_hash:text().notNull(),
  invoice_id:text().unique().references(()=>invoice_drafts.id), evidence_key:text(),
  created_at:text().notNull(), created_by:text().notNull()
},t=>[
  uniqueIndex('repair_transaction_sequence').on(t.transaction_id,t.sequence),
  index('repair_vehicle_chronology').on(t.vehicle_id,t.created_at,t.id),
  check('repair_document_type',sql`${t.kind} IN ('estimate','authorization','work_order','supplement','evidence','invoice','archive','reopen')`),
  check('repair_document_root',sql`(${t.sequence} = 1 AND ${t.id} = ${t.transaction_id} AND ${t.kind} = 'estimate') OR (${t.sequence} > 1 AND ${t.id} <> ${t.transaction_id} AND ${t.kind} <> 'estimate')`)
]);

export const shop_registration=sqliteTable('shop_registration',{
  id:text().primaryKey(),registered_name:text().notNull(),address:text().notNull(),ard_number:text().notNull(),
  revision:integer().notNull(),updated_at:text().notNull(),updated_by:text().notNull()
},t=>[check('current_shop_registration',sql`${t.id} = 'shop' AND ${t.revision} > 0`)]);

export const apg_owner_redemptions=sqliteTable('apg_owner_redemptions',{
  code_hash:text().primaryKey(),owner_id:text().notNull(),redeemed_at:text().notNull()
});

export const blueprint_watchdog=sqliteTable('blueprint_watchdog',{
  singleton:integer().primaryKey(), vehicle_cursor:text().notNull().default(''), next_at:integer().notNull().default(0)
},t=>[check('blueprint_watchdog_singleton',sql`${t.singleton}=1`)]);

export const vehicle_exteriors=sqliteTable('vehicle_exteriors',{
  vehicle_id:text().primaryKey().references(()=>vehicles.id,{onDelete:'cascade'}),paint:text(),
  issues_json:text().notNull().default('[]'),revision:integer().notNull().default(0)
});
