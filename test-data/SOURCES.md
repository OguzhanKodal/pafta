# Pafta stability corpus

DWG downloads, archives and the 30 MiB padded DXF are local fixtures and are ignored by Git. Keep the directory names below to reproduce the report.

## LibreDWG regression fixtures

All 142 case-insensitive DWG paths in upstream `test-data/` at commit `5bce41a5fc669bb7c69cc0c97dafd9dfc127d8b0`. The coverage includes R13, R14, R2000–R2018, pre-R13 and intentionally unusual fixtures. Download the [pinned archive](https://codeload.github.com/LibreDWG/libredwg/tar.gz/5bce41a5fc669bb7c69cc0c97dafd9dfc127d8b0) and extract the upstream `test-data/` directory into `test-data/libredwg/`. The per-file report records each relative path. The R2000 [DXF example](https://raw.githubusercontent.com/LibreDWG/libredwg/5bce41a5fc669bb7c69cc0c97dafd9dfc127d8b0/test-data/example_2000.dxf) is also run from `test-data/example_2000.dxf`.

## Architectural and mapping DWGs

Save these downloads under `test-data/real-world/`.

| Fixture | Publisher | Download |
| --- | --- | --- |
| ABERDEEN.dwg | South Dakota DOT | [DWG](https://dotfiles.sd.gov/cadd/city/DWG/ABERDEEN.dwg) |
| RAPID_CITY.dwg | South Dakota DOT | [DWG](https://dotfiles.sd.gov/cadd/city/DWG/RAPID_CITY.dwg) |
| SIOUX_FALLS.dwg | South Dakota DOT | [DWG](https://dotfiles.sd.gov/cadd/city/DWG/SIOUX_FALLS.dwg) |
| SD-open-band.dwg | South Dakota DOT | [DWG](https://dot.sd.gov/media/5e203307/sob.dwg) |
| SD-state.dwg | South Dakota DOT | [DWG](https://dot.sd.gov/media/8a92fa1f/Statem2.dwg) |
| Basemap.dwg | Cal Poly Facilities | [DWG](https://afd.calpoly.edu/facilities/campus-maps/maps/autocad/files/Basemap.dwg) |
| Basemap_Text.dwg | Cal Poly Facilities | [DWG](https://afd.calpoly.edu/facilities/campus-maps/maps/autocad/files/Basemap_Text.dwg) |
| Landscape.dwg | Cal Poly Facilities | [DWG](https://afd.calpoly.edu/facilities/campus-maps/maps/autocad/files/Landscape.dwg) |
| Topo.dwg | Cal Poly Facilities | [DWG](https://afd.calpoly.edu/facilities/campus-maps/maps/autocad/files/Topo.dwg) |
| Topo_25_Foot.dwg | Cal Poly Facilities | [DWG](https://afd.calpoly.edu/facilities/campus-maps/maps/autocad/files/Topo_25_Foot.dwg) |
| UNL_City_East_Innovation_Combined_Basemap_2020.dwg | University of Nebraska | [DWG](https://nupublicweb.blob.core.windows.net/$web/unop/docs/Business%20and%20Finance/facilities/cad/UNL_City_East_Innovation_Combined_Basemap_2020.dwg) |
| municipality.dwg | DWGFree, offered as a free download | [ZIP](https://dwgfree.com/wp-content/uploads/2021/03/Municipality-Building.zip) |
| Wellington-Gaps.dwg | Wellington City Council and AAM Ltd, CC BY 4.0 | [Catalogue item](https://www.arcgis.com/home/item.html?id=5def969853c2465fac44fb65dd539da0), [Buildings_Gaps.dwg in ZIP](https://gis-building-models-public-wcc-arcgis-prod.s3.ap-southeast-2.amazonaws.com/2022+3D+Buildings+Files/Buildings_Gaps.zip) |
| Wellington-Ngauranga.dwg | Wellington City Council and AAM Ltd, CC BY 4.0 | [Catalogue item](https://www.arcgis.com/home/item.html?id=6c71a85968c14a1592ccea2cf6bccf1e), [Ngauranga.dwg in ZIP](https://gis-building-models-public-wcc-arcgis-prod.s3.ap-southeast-2.amazonaws.com/2022+3D+Buildings+Files/Ngauranga.zip) |
| Wellington-Takapu-Valley.dwg | Wellington City Council and AAM Ltd, CC BY 4.0 | [Catalogue item](https://www.arcgis.com/home/item.html?id=15b8710a3d164e7ea7bd6b72590c9f87), [Takapu_Valley.dwg in ZIP](https://gis-building-models-public-wcc-arcgis-prod.s3.ap-southeast-2.amazonaws.com/2022+3D+Buildings+Files/Takapu_Valley.zip) |

## Local fixtures

- `pafta-plan.dxf` is the tracked Pafta model-space fixture.
- `stress-30mib.dxf` adds a long DXF comment before the final EOF of the plan fixture and has 31,457,217 bytes. It exercises import byte volume. It also tests recovery when LibreDWG reports an error after finding visible geometry.
- `adversarial/truncated.DWG` is the first 256 bytes of upstream `example_2000.dwg`. `adversarial/unsupported.dwg` contains the ASCII text `AC9999 synthetic unsupported DWG`.
