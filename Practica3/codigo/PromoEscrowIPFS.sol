// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.30;

/**
 * @title PromoEscrowLoyaltyIPFS
 * @dev Trabajo Tutelado (Práctica 3 - Niveles 1, 2 y 3) optimizado para desplegar
 *      por debajo del tope de gas por transacción EIP-7825 (16.77M gas) en Sepolia.
 */
contract PromoEscrowLoyaltyIPFS {

    error E(uint8 code);

    struct Campaign {
        bytes32 merkleRoot;
        address brand;
        uint256 rewardPerCode;
        uint256 remainingBudget;
        uint8 tierRequired;
        uint256 expirationTimestamp;
        bool isReclaimed;
        string cidManifiestoIPFS;
    }

    struct ClaimRecord {
        address winner;
        bool fraudulent;
        string ticketCid;
    }

    struct UserProfile {
        uint32 totalPoints;
        uint8 tier;
    }

    struct DocumentoIPFS {
        uint256 id;
        string cidIPFS;
        string tipo;
        uint256 fecha;
    }

    address public immutable storeAdmin;
    address public immutable notary;
    mapping(address => bool) private authorizedBrands;
    mapping(address => bool) private authorizedPosTerminals;

    string public notaryPublicKey;
    mapping(address => bool) public blacklisted;

    mapping(address => bytes32) public claimCommits;
    mapping(address => uint256) public commitBlock;

    mapping(address => string) public userFiles;
    uint256 private contadorDocumentos;
    mapping(address => DocumentoIPFS[]) private historialIPFS;

    mapping(address => UserProfile) private users;
    mapping(address => uint256) public brandEscrow;

    uint256 public campaignCount;
    mapping(uint256 => Campaign) public campaigns;
    mapping(uint256 => mapping(bytes32 => ClaimRecord)) public merkleClaims;

    string public sbtBaseURI;
    mapping(uint256 => mapping(address => uint256)) private sbtBalances;

    event BrandAuthorizationChanged(address indexed brand, bool authorized);
    event PosTerminalAuthorizationChanged(address indexed posTerminal, bool authorized);
    event NotaryPublicKeyUpdated(address indexed notary, string publicKey);
    event FileStoredIPFS(address indexed user, string cidIPFS, string tipo);
    event EscrowDeposited(address indexed brand, uint256 amount);
    event CampaignRegistered(
        uint256 indexed campaignId,
        address indexed brand,
        bytes32 merkleRoot,
        uint256 rewardPerCode,
        uint256 totalBudget,
        uint256 expirationTimestamp,
        string cidActaIPFS,
        string cidManifiestoIPFS
    );
    event ClaimCommitted(address indexed customer, bytes32 blindCommit, uint256 blockNumber);
    event MerkleRewardClaimed(
        uint256 indexed campaignId,
        address indexed winner,
        bytes32 indexed leafHash,
        uint256 amount,
        uint8 newTier,
        address posTerminal,
        string cidTicketIPFS
    );
    event FundsWithdrawn(address indexed brand, uint256 amount);
    event ExpiredFundsReclaimed(address indexed brand, uint256 totalAmount, uint256 codesCount);
    event FraudFlagged(
        bytes32 indexed codeHash,
        address indexed offender,
        string cidTicketIPFS,
        uint32 newPoints,
        uint8 newTier
    );
    event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value);
    event URI(string value, uint256 indexed id);

    constructor(address _notary) {
        if (_notary == address(0) || _notary == msg.sender) revert E(1);
        storeAdmin = msg.sender;
        notary = _notary;
    }

    function _onlyAdmin() internal view {
        if (msg.sender != storeAdmin) revert E(2);
    }

    function _onlyNotary() internal view {
        if (msg.sender != notary) revert E(3);
    }

    function _onlyCustomer() internal view {
        if (
            blacklisted[msg.sender] ||
            msg.sender == storeAdmin ||
            msg.sender == notary ||
            authorizedBrands[msg.sender] ||
            authorizedPosTerminals[msg.sender]
        ) revert E(4);
    }

    function authorizeBrand(address _brand, bool _status) external {
        _onlyAdmin();
        if (_brand == address(0) || _brand == storeAdmin || _brand == notary || authorizedPosTerminals[_brand]) revert E(5);
        authorizedBrands[_brand] = _status;
        emit BrandAuthorizationChanged(_brand, _status);
    }

    function authorizePosTerminal(address _pos, bool _status) external {
        _onlyAdmin();
        if (_pos == address(0) || _pos == storeAdmin || _pos == notary || authorizedBrands[_pos]) revert E(6);
        authorizedPosTerminals[_pos] = _status;
        emit PosTerminalAuthorizationChanged(_pos, _status);
    }

    function setSbtBaseURI(string calldata _newUri) external {
        _onlyAdmin();
        sbtBaseURI = _newUri;
        emit URI(_newUri, 1);
    }

    function setNotaryPublicKey(string calldata _pubKey) external {
        _onlyNotary();
        if (bytes(_pubKey).length == 0) revert E(8);
        notaryPublicKey = _pubKey;
        emit NotaryPublicKeyUpdated(msg.sender, _pubKey);
    }

    function getRoleOf(address _user) external view returns (string memory) {
        if (_user == storeAdmin) return "STORE_ADMIN";
        if (_user == notary) return "NOTARY";
        if (authorizedBrands[_user]) return "BRAND";
        if (authorizedPosTerminals[_user]) return "POS_TERMINAL";
        return "CUSTOMER";
    }

    function _pushDoc(string calldata _cid, string memory _tipo) internal {
        userFiles[msg.sender] = _cid;
        historialIPFS[msg.sender].push(DocumentoIPFS(++contadorDocumentos, _cid, _tipo, block.timestamp));
    }

    function setFileIPFS(string calldata file) external {
        if (blacklisted[msg.sender] || bytes(file).length == 0) revert E(9);
        _pushDoc(file, "TICKET_COMPRA");
        emit FileStoredIPFS(msg.sender, file, "TICKET_COMPRA");
    }

    function depositEscrow() external payable {
        if (!authorizedBrands[msg.sender] || msg.value == 0) revert E(10);
        brandEscrow[msg.sender] += msg.value;
        emit EscrowDeposited(msg.sender, msg.value);
    }

    function withdrawUnusedEscrow() external {
        uint256 amount = brandEscrow[msg.sender];
        if (amount == 0) revert E(11);
        brandEscrow[msg.sender] = 0;
        emit FundsWithdrawn(msg.sender, amount);
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert E(12);
    }

    function registerCampaign(
        bytes32 _merkleRoot,
        address _brand,
        uint256 _rewardPerCode,
        uint256 _maxCodes,
        uint8 _tierRequired,
        uint256 _expirationTimestamp,
        string calldata _cidActaIPFS,
        string calldata _cidManifiestoIPFS
    ) external returns (uint256 newId) {
        _onlyNotary();
        uint256 totalBudget = _rewardPerCode * _maxCodes;
        if (
            _merkleRoot == bytes32(0) ||
            !authorizedBrands[_brand] ||
            totalBudget == 0 ||
            _expirationTimestamp <= block.timestamp ||
            bytes(_cidActaIPFS).length == 0 ||
            bytes(_cidManifiestoIPFS).length == 0 ||
            brandEscrow[_brand] < totalBudget
        ) revert E(13);

        brandEscrow[_brand] -= totalBudget;
        newId = ++campaignCount;

        Campaign storage c = campaigns[newId];
        c.merkleRoot = _merkleRoot;
        c.brand = _brand;
        c.rewardPerCode = _rewardPerCode;
        c.remainingBudget = totalBudget;
        c.tierRequired = _tierRequired;
        c.expirationTimestamp = _expirationTimestamp;
        c.cidManifiestoIPFS = _cidManifiestoIPFS;

        _pushDoc(_cidManifiestoIPFS, "MANIFIESTO_MERKLE");
        emit CampaignRegistered(
            newId, _brand, _merkleRoot, _rewardPerCode, totalBudget,
            _expirationTimestamp, _cidActaIPFS, _cidManifiestoIPFS
        );
    }

    function commitClaim(bytes32 _blindCommit) external {
        _onlyCustomer();
        if (_blindCommit == bytes32(0)) revert E(14);
        claimCommits[msg.sender] = _blindCommit;
        commitBlock[msg.sender] = block.number;
        emit ClaimCommitted(msg.sender, _blindCommit, block.number);
    }

    function claimMerkleReward(
        uint256 _campaignId,
        string calldata _code,
        bytes32 _salt,
        bytes32[] calldata _merkleProof,
        string calldata _cidTicketIPFS,
        bytes calldata _posSignature
    ) external {
        _onlyCustomer();
        if (bytes(_cidTicketIPFS).length == 0) revert E(15);

        if (
            claimCommits[msg.sender] == bytes32(0) ||
            block.number <= commitBlock[msg.sender] ||
            claimCommits[msg.sender] != keccak256(abi.encodePacked(_code, _salt, msg.sender))
        ) revert E(16);
        delete claimCommits[msg.sender];
        delete commitBlock[msg.sender];

        bytes32 leaf = _verifyLeaf(_campaignId, _code, _salt, _merkleProof);
        _finalizeClaim(_campaignId, leaf, _verifyPos(_code, _cidTicketIPFS, _posSignature), _cidTicketIPFS);
    }

    function _verifyLeaf(
        uint256 _campaignId,
        string calldata _code,
        bytes32 _salt,
        bytes32[] calldata _proof
    ) internal view returns (bytes32 leaf) {
        leaf = keccak256(abi.encodePacked(_code, _salt));
        bytes32 h = leaf;
        for (uint256 i = 0; i < _proof.length; i++) {
            bytes32 el = _proof[i];
            h = h <= el ? keccak256(abi.encodePacked(h, el)) : keccak256(abi.encodePacked(el, h));
        }
        if (h != campaigns[_campaignId].merkleRoot) revert E(17);
    }

    function _finalizeClaim(
        uint256 _campaignId,
        bytes32 _leaf,
        address _pos,
        string calldata _cidTicketIPFS
    ) internal {
        Campaign storage camp = campaigns[_campaignId];
        ClaimRecord storage rec = merkleClaims[_campaignId][_leaf];
        UserProfile storage user = users[msg.sender];
        if (
            camp.merkleRoot == bytes32(0) ||
            camp.isReclaimed ||
            block.timestamp > camp.expirationTimestamp ||
            camp.remainingBudget < camp.rewardPerCode ||
            rec.winner != address(0) ||
            user.tier < camp.tierRequired
        ) revert E(18);

        rec.winner = msg.sender;
        rec.ticketCid = _cidTicketIPFS;
        camp.remainingBudget -= camp.rewardPerCode;

        _pushDoc(_cidTicketIPFS, "TICKET_MERKLE_JSON");

        user.totalPoints += 100;
        user.tier = _calcTier(user.totalPoints);
        _syncSBT(msg.sender, user.tier, user.totalPoints);

        uint256 payout = camp.rewardPerCode;
        emit MerkleRewardClaimed(_campaignId, msg.sender, _leaf, payout, user.tier, _pos, _cidTicketIPFS);

        (bool ok, ) = payable(msg.sender).call{value: payout}("");
        if (!ok) revert E(19);
    }

    function reclaimExpiredCampaignFunds(uint256 _campaignId) external {
        Campaign storage camp = campaigns[_campaignId];
        if (
            camp.brand != msg.sender ||
            camp.isReclaimed ||
            block.timestamp <= camp.expirationTimestamp ||
            camp.remainingBudget == 0
        ) revert E(20);

        uint256 refund = camp.remainingBudget;
        camp.remainingBudget = 0;
        camp.isReclaimed = true;

        emit ExpiredFundsReclaimed(msg.sender, refund, 1);
        (bool ok, ) = payable(msg.sender).call{value: refund}("");
        if (!ok) revert E(21);
    }

    function flagFraudulentMerkleTicket(uint256 _campaignId, bytes32 _leafHash) external {
        _onlyNotary();
        ClaimRecord storage rec = merkleClaims[_campaignId][_leafHash];
        address offender = rec.winner;
        if (offender == address(0) || rec.fraudulent) revert E(22);

        rec.fraudulent = true;
        blacklisted[offender] = true;

        UserProfile storage user = users[offender];
        user.totalPoints = user.totalPoints >= 100 ? user.totalPoints - 100 : 0;
        user.tier = _calcTier(user.totalPoints);
        _syncSBT(offender, user.tier, user.totalPoints);

        emit FraudFlagged(_leafHash, offender, rec.ticketCid, user.totalPoints, user.tier);
    }

    // Soulbound Tokens ERC-1155 (no transferibles)
    function uri(uint256) external view returns (string memory) {
        return bytes(sbtBaseURI).length > 0 ? sbtBaseURI : "ipfs://promoescrow-sbt/{id}.json";
    }
    function balanceOf(address _a, uint256 _id) external view returns (uint256) { return sbtBalances[_id][_a]; }
    function safeTransferFrom(address, address, uint256, uint256, bytes calldata) external pure { revert("SBT: transferencia prohibida"); }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0x01ffc9a7 || id == 0xd9b67a26 || id == 0x0e89341c; }

    function getUserSBTs(address _u) external view returns (bool bronze, bool silver, bool gold) {
        return (sbtBalances[1][_u] > 0, sbtBalances[2][_u] > 0, sbtBalances[3][_u] > 0);
    }

    function getUserProfile(address _u) external view returns (uint32 points, uint8 tier) {
        UserProfile memory u = users[_u];
        return (u.totalPoints, u.tier);
    }

    function obtenerHistorialIPFS(address _u) external view returns (DocumentoIPFS[] memory) {
        return historialIPFS[_u];
    }

    function _verifyPos(string calldata _code, string calldata _cid, bytes calldata _sig) internal view returns (address) {
        if (_sig.length != 65) revert E(23);
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", keccak256(abi.encodePacked(_code, _cid, msg.sender))));
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(_sig.offset)
            s := calldataload(add(_sig.offset, 32))
            v := byte(0, calldataload(add(_sig.offset, 64)))
        }
        if (v < 27) v += 27;
        address pos = ecrecover(ethHash, v, r, s);
        if (!authorizedPosTerminals[pos]) revert E(24);
        return pos;
    }

    function _syncSBT(address _u, uint8 _tier, uint32 _pts) internal {
        bool[3] memory shouldOwn = [_pts > 0, _tier >= 1, _tier >= 2];
        for (uint256 i = 0; i < 3; i++) {
            uint256 id = i + 1;
            uint256 cur = sbtBalances[id][_u];
            if (shouldOwn[i] && cur == 0) {
                sbtBalances[id][_u] = 1;
                emit TransferSingle(address(this), address(0), _u, id, 1);
            } else if (!shouldOwn[i] && cur > 0) {
                sbtBalances[id][_u] = 0;
                emit TransferSingle(address(this), _u, address(0), id, 1);
            }
        }
    }

    function _calcTier(uint32 _pts) internal pure returns (uint8) {
        return _pts >= 500 ? 2 : (_pts >= 200 ? 1 : 0);
    }
}
