# Atlas sources

The practice roster includes the 193 United Nations member states and its two non-member observer states. The map uses Vatican City for the Holy See and Palestine for the State of Palestine. [UN member states](https://www.un.org/en/about-us/member-states) · [UN observer states](https://www.un.org/en/about-us/non-member-states)

The six practice regions follow the UN M49 geographic groupings. North America includes Northern America, Central America, and the Caribbean. [UN M49 overview](https://unstats.un.org/unsd/methodology/m49/overview/)

The 27 subregions are practice groups based on commonly used geographic names. Each country appears in one group, including countries that cross continents or belong to several regional definitions. For example, Egypt appears in North Africa and the Middle East group covers the countries assigned to Asia.

The map outlines and original label coordinates come from Natural Earth’s public-domain 1:50 million Admin 0 Countries data, version 5.1.2. The outlines follow the dataset’s de facto boundary conventions. Non-quiz territories appear as map context. Both the world and Pacific views use Natural Earth I projection. [Natural Earth dataset](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/) · [Versioned GeoJSON](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_countries.geojson) · [Terms of use](https://www.naturalearthdata.com/about/terms-of-use/) · [Projection reference](https://github.com/d3/d3-geo/blob/main/src/projection/naturalEarth1.js)

Run `python3 scripts/build-atlas.py` from the project root to regenerate `public/data/atlas.json` and `public/data/regions.json`. The script uses the Python standard library and downloads the pinned GeoJSON. Pass `--source /path/to/ne_50m_admin_0_countries.geojson` to use a local copy of the same data.
