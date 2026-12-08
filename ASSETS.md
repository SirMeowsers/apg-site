# Asset provenance and local fixtures

## Included media

The nine Outlines/GetOutlines raster blueprint sets for R129, W140, earlier W202, W203, R170, Ford Econoline, Nissan S12 hatchback, archived Nissan S12 coupe, and W124 are distributed under CC BY 4.0. APG checked each item’s license link and matched the originals and crops to the recorded SHA-256 hashes. The [active](backend/assets/blueprint-sources.json) and [archived](backend/assets/archived-blueprint-sources.json) manifests give item-level source links, attribution, crop and mirroring details, and checksums. The gallery and blueprint service carry those credits. [CC BY 4.0 license](https://creativecommons.org/licenses/by/4.0/)

The vendored bcrypt.js and model-viewer libraries retain their [BSD license](backend/vendor/bcryptjs/LICENSE) and [Apache license](backend/vendor/model-viewer/LICENSE). The [model credit files](backend/assets/model-credits/) contain the upstream attribution and source links used by APG’s catalog.

## Synthetic media

`backend/fixtures/assets/` holds APG-generated images labeled **APG TEST FIXTURE**. They preserve the routes, formats, and dimensions used by the work showcase, blueprint gallery, desktop cache, and W202 controls. The fixtures use synthetic pixels. The renderer tests use a small synthetic GLB grid.

- The three private blueprint sets are `w202-c280-dimensions`, `w202-user-four-view`, and `w210`. Their catalog entries and full-sheet routes use synthetic images in a clean clone.
- The four `paintwork-*.jpg` photos and the W202 exterior poster, turntable, paint mask, and surface atlas use synthetic images. The retired fabrication photo is omitted.
- The original W202 GLB and all hosted model payloads are excluded. The 3D catalog, preview, model storage and download logic, source links, and attribution remain. The tests exercise the model pipeline with a synthetic GLB and local storage adapters.

## Obtain approved media

Ask the APG asset owner for files whose repository redistribution is authorized in writing, or use the source listed in the applicable credit record and retain its license and attribution. Keep separately authorized images under the ignored `backend/authorized-assets/` directory with paths matching the fixture paths. For an owner-supplied blueprint, supply its original sheet under `originals/` and all corresponding cropped views at once. The build checks their checksums against the source manifest and stops if the set is incomplete or the bytes differ. For a new drawing, document the permission and update the manifest to describe its actual source and crops.

Use an isolated test object store for separately authorized 3D payloads. Model delivery reads the `BUCKET` binding and catalog object keys defined by `backend/src/car-model-catalog.mjs` and `backend/src/car-model-storage.mjs`. Repository credentials and production bucket contents are outside this source checkout.
