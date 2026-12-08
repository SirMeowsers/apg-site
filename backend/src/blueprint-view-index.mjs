import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { approvedAsset, projectAsset } from '../project-assets.mjs';
import sources from '../assets/blueprint-sources.json' with {type: 'json'};
import archive from '../assets/archived-blueprint-sources.json' with {type: 'json'};

const hash = file => createHash('sha256').update(readFileSync(projectAsset(file))).digest('hex');

export const blueprintSources = sources.map(item => {
  if (item.licenseUrl) return item;

  const sheet = 'originals/' + item.originalFile;
  const side = item.key + '-blueprint.png';
  const views = Object.values(item.angles);
  const files = [[sheet, item.originalSha256], [side, item.outputSha256],
    ...views.map(view => [view.file, view.sha256])];
  if (files.some(([file]) => approvedAsset(file))) {
    for (const [file, expected] of files) {
      if (!approvedAsset(file) || hash(file) !== expected) {
        throw new Error('Authorized blueprint must include the original sheet and all matching views: ' + file);
      }
    }
    return item;
  }

  return {
    ...item,
    provider: 'APG synthetic fixture',
    source: 'APG synthetic fixture',
    license: 'APG test fixture',
    changes: 'Synthetic images with the original view dimensions for local tests.',
    notice: 'Test fixture. The owner-supplied artwork is excluded from the source repository.',
    originalSha256: hash(sheet),
    outputSha256: hash(side),
    angles: Object.fromEntries(Object.entries(item.angles).map(([angle, view]) =>
      [angle, { ...view, sha256: hash(view.file) }])),
  };
});

// The hosted Worker embeds the same table at build time. The service API uses its keys to validate map placements.
export const bundledBlueprintViews = Object.fromEntries([...blueprintSources,...archive].map(item => {
  const views = {side:{src:'/assets/'+item.key+'-blueprint.png',mirror:!!item.sideMirror,sha256:item.outputSha256,width:item.width,height:item.height}};
  for (const [angle,source] of Object.entries(item.angles || {})) {
    views[angle]={src:'/assets/'+source.file,width:source.width,height:source.height,sha256:source.sha256};
  }
  return [item.key,views];
}));

function blueprintReference(item) {
  return {
    key:item.key,caption:item.title,variant:item.variant||'',credit:item.provider,sourceUrl:/^https:\/\//.test(item.source)?item.source:'',
    license:item.license,licenseUrl:item.licenseUrl||'',notice:item.notice||'',changes:item.changes||'',views:bundledBlueprintViews[item.key]
  };
}

export const bundledBlueprintLibrary=blueprintSources.map(blueprintReference);
export const archivedBlueprintReferences=Object.fromEntries(archive.map(item=>[item.key,blueprintReference(item)]));
