const baseUrl = "https://openapi.tidal.com/v2";

// Profile URLs
const profileUrl = baseUrl + "/users/me";

// Collections URLs
const savedArtistsUrl = baseUrl + "/userCollectionArtists/me/relationships/items?include=items";
const savedAlbumsUrl = baseUrl + "/userCollectionAlbums/me/relationships/items?include=items,items.artists";
const savedTracksUrl = baseUrl + "/userCollectionTracks/me/relationships/items?include=items,items.artists,items.albums";
const savedVideosUrl = baseUrl + "/userCollectionVideos/me/relationships/items?include=items,items.artists,items.albums";

const collectionsFolder = "collection";

// Playlist URLs
const playlistsUrl = baseUrl + "/userCollectionPlaylists/me/relationships/items?include=items,items.owners";
const playlistUrl = baseUrl + "/playlists/";
const coverArtPath = "/relationships/coverArt?include=coverArt";
const tracksPath = "/relationships/items?include=items,items.artists,items.albums";

function callApi(url, options)
{
    do
    {
        var response = UrlFetchApp.fetch(url, options);

        // Check if response was successful
        if (response.getResponseCode() == 200)
        {
            return response;
        }

        var headers = response.getHeaders();
        if (headers.hasOwnProperty("Retry-After"))
        {
            Logger.log("Sleeping for " + headers["Retry-After"] + " secs");
            Utilities.sleep(headers["Retry-After"] * 1000);
        }
        else
        {
            // We're expecting an error at this point, but just return it to crash out
            Logger.log(headers);
            return response;
        }
    } while (true);
}

function getData(accessToken, url, getAllPages = false)
{
    var headers = {
        "Authorization": "Bearer " + accessToken,
        "Content-Type": "application/json"
    };

    var options = {
        "muteHttpExceptions": true,
        "headers": headers
    };

    var firstPageResp = callApi(url, options);
    var firstPage = firstPageResp.getContentText();

    // Bail out if we only wanted the first page
    if (!getAllPages)
    {
        return firstPage;
    }

    // Put first page in array for return with following pages
    var data = [firstPage];

    var pageObj = JSON.parse(firstPage);
    // Strip any outer shell, if there is one
    if (Object.values(pageObj).length == 1)
    {
        pageObj = Object.values(pageObj)[0];
    }

    // Retrieve URL for next page
    var nextPageUrl = pageObj.links.next;
    while (nextPageUrl)
    {
        // Retrieve the next page
        var nextPageResp = callApi(baseUrl + nextPageUrl, options);
        var nextPage = nextPageResp.getContentText();
        data.push(nextPage);

        // Retrieve URL for next page
        pageObj = JSON.parse(nextPage);
        // Strip any outer shell, if there is one
        if (Object.values(pageObj).length == 1)
        {
            pageObj = Object.values(pageObj)[0];
        }
        nextPageUrl = pageObj.links.next;
    }

    return data;
}

function collateResources(resources)
{
    var out = {};
    resources.forEach(element =>
    {
        // Set up resource types
        let type = element.type;
        if (!out.hasOwnProperty(type))
        {
            out[type] = new Map();
        }

        let id = element.id;
        if (!out[type].has(id))
        {
            out[type].set(id, element);
        }
        else
        {
            var newElement = {
                ...out[type].get(id),
                ...element
            };

            out[type].set(id, newElement);
        }
    });

    return out;
}

function integrateResources(parentResources, childResources, resourceType)
{
    // Filter down to parent resources with children of the specified type
    var filteredParents = parentResources.filter(
        (resource) => resource?.relationships?.[resourceType]?.data != null)

    // Iterate through each parent resource
    return filteredParents.map((resource) =>
    {
        // Iterate through each child of specified type
        resource.relationships[resourceType].data =
            resource.relationships[resourceType].data.map((child) =>
            {
                if (child.type != resourceType)
                {
                    Logger.log("Child resource type (" + child.type +
                        ") doesn't match expected: " + resourceType);
                    return child;
                }

                if (!childResources.has(child.id))
                {
                    Logger.log("Child resource (" + child.id +
                        ") not found.");
                    return child;
                }

                // Retrieve the relevant child object
                return childResources.get(child.id);
            });
        return resource;
    });
}

function sortByName(first, second) 
{
    if (first.attributes.name < second.attributes.name)
    {
        return -1;
    }
    if (first.attributes.name > second.attributes.name)
    {
        return 1;
    }

    // names must be equal
    return 0;
}

function tracksToCSV(tracks)
{
    var csvData = "title, artists, album, id, isrc, date added\n";

    tracks.forEach(track =>
    {
        var line = JSON.stringify(track.attributes.title) + ",";

        // Retrieve artists from sorted data
        var artists = track.relationships.artists.data
            .map(artist => artist.attributes?.name ?? artist.id)
            .join(";");
        line += JSON.stringify(artists) + ",";

        // Retrieve albums from sorted data
        var albums = track.relationships.albums.data
            .map(album => album.attributes?.name ?? album.id)
            .join(";");
        line += JSON.stringify(albums) + ",";

        line += track.id + ",";
        line += track.attributes.isrc + ",";
        if (track.hasOwnProperty("meta") && track.meta.hasOwnProperty("addedAt"))
        {
            line += track.meta.addedAt;
        }
        csvData += line + "\n"
    });

    return csvData;
}

function backupProfile()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var data = getData(accessToken, profileUrl);

    // Save to disk
    common.updateOrCreateJsonFile(config.backupDir, "profile.json", data);
}

function backupSavedArtists()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedArtistsUrl, true);

    // Fold arrays from responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);
    var data = collateResources(basicData.concat(includedData));
    data = [...data["artists"].values()];

    // Sort artists by name
    data.sort(sortByName);

    // Make a folder for files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "artists";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", data);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, id, popularity, date added\n";

        data.forEach(artist =>
        {
            var line = JSON.stringify(artist.attributes.name) + ",";
            line += artist.id + ",";
            line += artist.attributes.popularity + ",";
            line += artist.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedAlbums()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedAlbumsUrl, true);

    // Fold arrays from responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    var data = collateResources(basicData.concat(includedData));
    var albumData = [...data["albums"].values()];
    albumData = integrateResources(albumData, data["artists"], "artists");

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "albums";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", albumData);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, artists, id, date added\n";

        albumData.forEach(album =>
        {
            var line = JSON.stringify(album.attributes.title) + ",";

            // Retrieve artists from sorted data
            var artists = album.relationships.artists.data
                .map(artist => artist.attributes?.name ?? artist.id).join(";");
            line += JSON.stringify(artists) + ",";

            line += album.id + ",";
            line += album.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedTracks()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedTracksUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    var data = collateResources(basicData.concat(includedData));
    var trackData = [...data["tracks"].values()];
    trackData = integrateResources(trackData, data["artists"], "artists");
    trackData = integrateResources(trackData, data["albums"], "albums");

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "tracks";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", trackData);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = tracksToCSV(trackData);
        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedVideos()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedVideosUrl, true);

    // Fold arrays from responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    var data = collateResources(basicData.concat(includedData));
    var videoData = [...data["videos"].values()];
    videoData = integrateResources(videoData, data["artists"], "artists");
    videoData = integrateResources(videoData, data["albums"], "albums");

    // Make a folder for files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "videos";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", videoData);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = tracksToCSV(videoData);
        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupPlaylists()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, "playlists").getId();

    // Retrieve a list of all the playlists
    var rawData = getData(accessToken, playlistsUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);
    var collatedData = collateResources(basicData.concat(includedData));
    var allPlaylists = [...collatedData["playlists"].values()];

    // Save a list of playlists
    if (config.outputFormat.includes("raw"))
    {
        // Save the json file in the indicated Google Drive folder
        common.updateOrCreateJsonFile(backupFolder, "playlists.json", allPlaylists);
    }

    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, type, owner, access, uri, itemCount, description\n";

        allPlaylists.forEach(list =>
        {
            var line = JSON.stringify(list.attributes.name) + ",";
            line += list.attributes.playlistType + ",";

            // Retrieve albums from sorted data
            var ownerIds = list.relationships.owners.data.map(owner => owner.id).join(";");
            line += JSON.stringify(ownerIds) + ",";

            line += list.attributes.accessType + ",";
            line += list.id + ",";
            line += list.attributes.numberOfItems + ",";
            line += JSON.stringify(list.attributes.description);
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, "playlists.csv", csvData);
    }

    // Retrieve a meta list of playlists for service purposes
    var metaListFile =
        common.findOrCreateFile(backupFolder, "meta.list.json", "{}");
    let metaList = common.getJsonFileContent(metaListFile);
    let killList = { ...metaList };

    // Iterate through the lists, retrieve & backup each one
    for (let list of allPlaylists)
    {
        // Setup playlist filename
        var filename = list.attributes.name + "_" + list.id;
        filename = filename.replace(/[^a-z0-9_-]/gi, '_').toLowerCase();

        // Check if this playlist has been updated since last backup
        if (metaList[filename] &&
            metaList[filename].lastModified == list.attributes.lastModifiedAt)
        {
            delete killList[filename];
            continue;
        }

        // Download cover images for playlists
        if (config.downloadPlaylistCover)
        {
            var imgUrl = playlistUrl + list.id + coverArtPath;
            var imgData = JSON.parse(getData(accessToken, imgUrl));
            var imgObj = imgData.included[0].attributes.files.find((image) => image.meta.height == "480");
            if (imgObj)
            {
                var img = UrlFetchApp.fetch(imgObj.href).getAs('image/jpeg');
                common.updateOrCreateBlobFile(backupFolder, filename + ".jpg", img);
            }
        }

        // Retrieve playlist tracks
        var trackUrl = playlistUrl + list.id + tracksPath;
        var rawTrackData = getData(accessToken, trackUrl, true);

        // Fold array of responses into single structure
        var includedTrackData = common.collateArrays("included", rawTrackData);
        var basicTrackData = common.collateArrays("data", rawTrackData);

        var trackData = collateResources(basicTrackData.concat(includedTrackData));
        // Grab tracks from data, or handle a lack of tracks
        var tracks = [...(trackData["tracks"]?.values() ?? [])];
        tracks = integrateResources(tracks, trackData["artists"] ?? new Map(), "artists");
        tracks = integrateResources(tracks, trackData["albums"] ?? new Map(), "albums");

        list.tracks = tracks;

        if (config.outputFormat.includes("raw"))
        {
            // Save the json file in the indicated Google Drive folder
            common.updateOrCreateJsonFile(backupFolder, filename + ".json", list);
        }

        if (config.outputFormat.includes("csv"))
        {
            var csvData = tracksToCSV(tracks);
            common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
        }

        if (config.outputFormat.includes("xspf"))
        {
            var ns = XmlService.getNamespace("http://xspf.org/ns/0/");
            var root = XmlService.createElement("playlist", ns)
                .setAttribute("version", "1");

            var ownerIds = list.relationships.owners.data.map(owner => owner.id).join(";");
            root.addContent(
                common.xmlElement("creator", ownerIds));
            root.addContent(common.xmlElement("annotation", list.attributes.description));
            root.addContent(common.xmlElement("title", list.attributes.name));

            var listLinks = Object.groupBy(list.attributes.externalLinks, link => link.meta.type);
            root.addContent(common.xmlElement("location", listLinks.TIDAL_SHARING[0].href));
            root.addContent(common.xmlElement("identifier", list.id));

            var trackList = XmlService.createElement("trackList");

            tracks.forEach(track =>
            {
                var trackElement = XmlService.createElement("track");
                trackElement.addContent(common.xmlElement("identifier", track.id));
                trackElement.addContent(common.xmlElement("title", track.attributes.title));

                var artists = track.relationships.artists.data
                    .map(artist => artist.attributes?.name ?? artist.id)
                    .join(";");
                trackElement.addContent(common.xmlElement("creator", artists));

                var albums = track.relationships.albums.data
                    .map(album => album.attributes?.name ?? album.id)
                    .join(";");
                trackElement.addContent(common.xmlElement("album", albums));
                // trackElement.addContent(
                //     common.xmlElement("trackNum", track.track.track_number));
                if (track.hasOwnProperty("meta") && track.meta.hasOwnProperty("addedAt"))
                {
                    trackElement.addContent(
                        common.xmlElement("meta", track.meta.addedAt)
                            .setAttribute("rel", "date_added"));
                }

                var trackLinks = Object.groupBy(track.attributes.externalLinks, link => link.meta.type);
                trackElement.addContent(common.xmlElement("location", trackLinks.TIDAL_SHARING[0].href));

                trackList.addContent(trackElement);
            });
            root.addContent(trackList);

            // Prepare XML for output
            var document = XmlService.createDocument(root);
            var output = XmlService.getPrettyFormat().format(document);
            common.updateOrCreateFile(backupFolder, filename + ".xspf", output);
        }

        // Update meta playlist list with new info
        metaList[filename] = {
            "id": list.id,
            "name": list.attributes.name,
            "lastModified": list.attributes.lastModifiedAt
        };
        delete killList[filename];

        // Write the meta list, so we don't lose anything
        metaListFile.setContent(JSON.stringify(metaList));
    }

    // Delete playlists that no longer exist,
    // i.e. on the meta list, but not returned by the API
    if (config.removeMissingPlaylists && Object.keys(killList).length > 0)
    {
        for (const [filename, info] of Object.entries(killList))
        {
            common.deleteFile(backupFolder, filename + ".json");
            common.deleteFile(backupFolder, filename + ".csv");
            common.deleteFile(backupFolder, filename + ".xspf");
            common.deleteFile(backupFolder, filename + ".jpg");

            // Remove the now-deleted file from the meta list
            delete metaList[filename];

            // Write the meta list, so we don't lose anything
            metaListFile.setContent(JSON.stringify(metaList));
        }
    }
}

function backupCollection()
{
    backupSavedArtists();
    backupSavedTracks();
    backupSavedAlbums();
    backupSavedVideos();
}

function main()
{
    backupProfile();
    backupCollection();
    backupPlaylists();
}